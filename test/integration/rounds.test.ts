/** A schedule that keeps one id for ever: its page is about one run, and lists the others. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { runFile } from "../../server/api/run-file.ts";
import { taskRun } from "../../server/api/tasks.ts";
import { config } from "../../server/config.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { owner } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const line = (ago: number, trace: string, attributes: Record<string, string>) => JSON.stringify({ TraceId: trace, Timestamp: new Date(NOW - ago).toISOString(), ServiceName: "school", Environment: "PRD", SeverityText: "info", LogAttributes: { "task.id": "inbox", workerId: "worker-2", ...attributes } });
const ended = (ago: number, trace: string, type: string, attempt = 1) => line(ago, trace, { operation: "inbox.read", "task.kind": "inbox.read", "task.attempt": String(attempt), outcome: type === "DONE" ? "succeeded" : "failed", "taskOutcome.type": type, durationMs: "2000" });
const run = (ago: number, trace: string, type = "DONE") => [line(ago + 2000, trace, { action: "task.started", operation: "task.inbox.read", "task.attempt": "1" }), ended(ago, trace, type)];

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  // 250 minutes, more lines than one answer holds. The fifth back was tried twice, the ninth back gave up, and so did one of long ago, at its second try.
  await insert("logs", Array.from({ length: 250 }, (_, i) => (i === 5 ? [...run(5 * MINUTE + 20_000, "again-1", "RETRY"), ended(5 * MINUTE, "again-2", "DONE", 2)] : i === 200 ? [...run(200 * MINUTE + 20_000, "old-1", "RETRY"), ended(200 * MINUTE, "old-2", "DEAD", 2)] : run(i * MINUTE, `run-${i}`, i === 9 ? "DEAD" : "DONE"))).flat().join("\n"));
  await insert("logs", [3, 2, 1].flatMap((ago) => run(ago * MINUTE, "", ago === 2 ? "DEAD" : "DONE")).map((one) => one.replace('"task.id":"inbox"', '"task.id":"bare"')).join("\n"));
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});
const file = (at?: string, id = "inbox") => forVigie(() => runFile({ id, env: "PRD", to: NOW, at }, owner));

test.skipIf(!CH)("without saying which, the last one, with its own try and its own lines", async () => {
  const last = await file();
  expect(last).toMatchObject({ state: "DONE", tries: [{ n: 1, trace: "run-0" }], pace: MINUTE });
  expect(last.logs.every(({ trace }) => trace === "run-0")).toBe(true);
  expect(last.rounds.slice(0, 2).map(({ id }) => id)).toEqual(["run-0", "run-1"]);
  expect(last.rounds).toHaveLength(60);
});
test.skipIf(!CH)("one of them, by the trace of any of its tries", async () => {
  for (const at of ["again-1", "again-2"]) expect(await file(at)).toMatchObject({ state: "DONE", tries: [{ n: 1, trace: "again-1", failed: true }, { n: 2, trace: "again-2" }] });
  expect(await file("run-9")).toMatchObject({ state: "FAILED", tries: [{ trace: "run-9", failed: true }] });
});
test.skipIf(!CH)("a link to one of long ago still opens it", async () => {
  const old = await file("run-240");
  expect(old.tries).toMatchObject([{ trace: "run-240" }]);
  expect(old.rounds.at(-1)).toMatchObject({ id: "run-240", state: "DONE" });
});
test.skipIf(!CH)("one of long ago that was tried again is whole, and no recent one is taken for its next try", async () => {
  for (const at of ["old-1", "old-2"]) {
    const old = await file(at);
    expect(old).toMatchObject({ state: "FAILED", round: "old-2", tries: [{ trace: "old-1" }, { trace: "old-2" }] });
    expect(old.logs.every(({ trace }) => trace.startsWith("old-"))).toBe(true);
  }
});
test.skipIf(!CH)("without a trace each is one all the same, and opens by when it began", async () => {
  const last = await file(undefined, "bare");
  expect(last).toMatchObject({ state: "DONE", tries: [{ n: 1 }], round: last.rounds[0]!.id });
  expect(last.rounds.map(({ state }) => state)).toEqual(["DONE", "FAILED", "DONE"]);
  expect(await file(last.rounds[1]!.id, "bare")).toMatchObject({ state: "FAILED", round: last.rounds[1]!.id, tries: [{ failed: true }] });
});
test.skipIf(!CH)("an agent is told the last one, and how many there were", async () => {
  const { attempts, rounds } = await forVigie(() => taskRun("inbox", "PRD"));
  expect(attempts).toHaveLength(1);
  expect(rounds.length).toBeGreaterThan(190);
});
