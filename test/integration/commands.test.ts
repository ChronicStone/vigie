import { beforeAll, describe, expect, test } from "bun:test";
import { commandRuns } from "../../server/api/commands.ts";
import { insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

const CH = process.env.CLICKHOUSE_URL;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const env = `COMMANDS${NOW}`;
const input = { env, from: NOW - 3_600_000, to: NOW };

const ran = (name: string, minutes: number, more: Record<string, string>, attributes: object = {}) => ({ Timestamp: new Date(NOW - minutes * 60_000).toISOString(), ServiceName: "shop-api", Environment: env, SeverityText: "info", TraceId: `trace-${name}`, ResourceAttributes: { "service.instance.id": "api-1" }, LogAttributes: { operation: "command.run", "command.name": name, "command.durationMs": "4200", ...more, ...attributes } });

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  const rows = [
    ran("db:migrate", 50, { "command.args": "--force", "command.exitCode": "0", outcome: "succeeded" }),
    // It says nothing of how it went, and leaves with a code.
    ran("stock:count", 30, { "command.exitCode": "2" }),
    ran("customers:merge", 10, { "command.exitCode": "1", outcome: "failed", "error.message": "Two currencies" }),
    ran("db:seed", 90, { "command.exitCode": "0", outcome: "succeeded" }),
    // The app calls it by a name of its own.
    ran("stock:order", 55, { operation: "stock.ordered", "command.exitCode": "0", outcome: "succeeded" }),
    { ...ran("request", 5, {}), LogAttributes: { operation: "orders.index", outcome: "succeeded" } },
  ];
  await insert("logs", rows.map((row) => JSON.stringify(row)).join("\n"));
}, 60_000);

describe.skipIf(!CH)("commands", () => {
  test("each one of the period is a run, newest first, and a code other than 0 is a failure", async () => {
    const { rows, failed, finished, trend } = await commandRuns(input);
    expect(rows.map(({ name, failed }) => [name, failed])).toEqual([["customers:merge", true], ["stock:count", true], ["db:migrate", false], ["stock:order", false]]);
    expect(rows[2]).toMatchObject({ args: "--force", exit: "0", took: 4200, service: "shop-api", trace: "trace-db:migrate" });
    expect(rows[0]!.error).toBe("Two currencies");
    expect([failed, finished]).toEqual([2, 2]);
    expect(trend.failed.reduce((sum: number, n) => sum + (n ?? 0), 0)).toBe(2);
  });
});
