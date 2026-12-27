import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { collect } from "../../server/builder/collect.ts";
import { entity } from "../../server/builder/index.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { keep } from "../../server/definitions/store.ts";
import { db } from "../../server/state/db.ts";
import { config } from "../../server/config.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { globalSearch } from "../../server/search.ts";

const CH = process.env.CLICKHOUSE_URL;
const at = new Date(Date.now() - 600_000).toISOString();
const log = (attributes: Record<string, string>, environment = "PRD") => ({ Timestamp: at, ServiceName: "api", InstanceId: "one", Environment: environment, SeverityText: "info", LogAttributes: attributes });
const logs = [
  log({ method: "POST", "route.pattern": "/v1/orders", status: "200", durationMs: "40", "user.id": "rose" }),
  log({ method: "GET", "route.pattern": "/v1/orders", status: "200", durationMs: "40", "user.id": "rose" }),
  log({ method: "GET", "route.pattern": "/v1/hidden", status: "200", durationMs: "40" }, "STG"),
  log({ "task.kind": "receipts.email", "task.id": "run-000123", "task.key": "order:7781", durationMs: "30", outcome: "succeeded", "taskOutcome.type": "DONE" }),
];
const find = async (q: string) => (await globalSearch({ q, env: "PRD" })).map(({ kind, label }) => `${kind} ${label}`);

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  await insert("logs", logs.map((row) => JSON.stringify(row)).join("\n"));
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("find", () => {
  test("words in any order find a route, of this environment only", async () => {
    expect(await find("orders post")).toEqual(["route POST /v1/orders"]);
    expect(await find("hidden")).toEqual([]);
  });

  test("a run by its id, and by what it was about", async () => {
    expect(await find("run-000123")).toContain("run receipts.email run-000123");
    expect(await find("7781")).toEqual(["run receipts.email order:7781"]);
  });

  test("a thing of the app by the name of its page", async () => {
    keep(DEFAULT_PROJECT, { manifest: collect([entity("order", { title: "Orders" })]).manifest, places: {}, by: "Lena", note: "" });
    for (const typed of ["7781", "Order 7781", "7781 order"]) expect(await globalSearch({ q: typed, env: "PRD" })).toEqual([{ kind: "entity", group: "Orders", label: "7781", thing: { entity: "order", id: "7781" }, to: "/entities/order/7781" }]);
    expect(await find("parcel 7781")).toEqual([]);
    db.query("DELETE FROM definitions").run();
  });

  test("a queue and a person by a part of their name", async () => {
    expect(await find("receipts")).toContain("queue receipts.email");
    expect(await find("ros")).toEqual(["person rose"]);
  });

  test("a store that cannot answer is not the same as nothing found", async () => {
    await exec("RENAME TABLE logs TO logs_away, req_1m TO req_1m_away, task_1m TO task_1m_away");
    try {
      await expect(find("run-000123")).rejects.toThrow("could not be read");
    } finally {
      await exec("RENAME TABLE logs_away TO logs, req_1m_away TO req_1m, task_1m_away TO task_1m");
    }
    expect(await find("run-000123")).toContain("run receipts.email run-000123");
  });

  test("a sign is only a sign, and one letter asks nothing", async () => {
    expect(await find("%%")).toEqual([]);
    expect(await find("'; DROP")).toEqual([]);
    expect(await find("o")).toEqual([]);
  });
});
