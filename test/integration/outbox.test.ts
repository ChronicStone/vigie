import { afterAll, beforeAll, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { runFile } from "../../server/api/run-file.ts";
import { tracePage } from "../../server/api/trace-page.ts";
import { workerBoard, workerFile } from "../../server/api/workers.ts";
import { config } from "../../server/config.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { owner } from "../support/new-server.ts";

/** What the workers of an outbox say, once Vigie has it. They have names of their own, and one container after the other has the same host. */
const CH = process.env.CLICKHOUSE_URL;
const MINUTE = 60_000;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const at = (minutes: number) => new Date(NOW - minutes * MINUTE).toISOString();
const log = (minutes: number, attributes: Record<string, string>, trace = "", env = "PRD") => JSON.stringify({ TraceId: trace, Timestamp: at(minutes), ServiceName: "shop", Environment: env, SeverityText: "info", InstanceId: "box", LogAttributes: attributes });
const [LOST, NEW] = ["worker-1-aaaa", "worker-1-bbbb"];
const period = { env: "PRD", from: NOW - 60 * MINUTE, to: NOW };

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  await insert("logs", [
    log(30, { action: "task.started", operation: "task.report.build", "task.id": "r1", "task.key": "2026-11", "task.attempt": "1", workerId: LOST }, "try-1"),
    log(28, { operation: "report.build", "task.id": "r1", "task.kind": "report.build", "task.key": "2026-11", "task.attempt": "1", outcome: "failed", "taskOutcome.type": "LEASE_LOST", "taskOutcome.code": "LEASE_LOST", "taskOutcome.reclaimed": "true", workerId: LOST }),
    log(28, { action: "task.started", operation: "task.report.build", "task.id": "r1", "task.key": "2026-11", "task.attempt": "2", workerId: NEW }, "try-2"),
    log(20, { operation: "report.build", "task.id": "r1", "task.kind": "report.build", "task.key": "2026-11", "task.attempt": "2", outcome: "succeeded", durationMs: "480000", workerId: NEW }, "try-2"),
    // A try of less than a millisecond starts and ends at the same time.
    ...Array.from({ length: 12 }, (_, i) => [
      log(10, { operation: "ping", "task.id": `quick-${i}`, "task.kind": "ping", "task.attempt": "1", outcome: "succeeded", durationMs: "0", workerId: NEW }, `quick-${i}`, "STG"),
      log(10, { action: "task.started", operation: "task.ping", "task.id": `quick-${i}`, "task.attempt": "1", workerId: NEW }, `quick-${i}`, "STG"),
    ]).flat(),
    // A line that the app writes itself in a run has no worker, and is given the name of the process.
    log(20, { "task.id": "r1", workerId: "box" }),
  ].join("\n"));
  await insert("metrics_gauge", JSON.stringify({ TimeUnix: at(0.1), Environment: "PRD", ServiceName: "shop", MetricName: "process.memory.usage", MetricUnit: "By", Value: 100 * 1048576, Attributes: { "service.instance.id": "box" } }));
  // The app wrote the message, and the relay that passed it on said it too.
  const put = (service: string, span: string, parent: string, minutes: number, ids: string[]) => JSON.stringify({ Timestamp: at(minutes), ServiceName: service, Environment: "PRD", TraceId: "order-7", SpanId: span, ParentSpanId: parent, SpanName: span, EventsTimestamp: ids.map(() => at(minutes)), EventsName: ids.map(() => "task.recorded"), EventsAttributes: ids.map((id) => ({ "task.id": id, "task.kind": "mail.send" })) });
  await insert("spans", [put("api", "request", "", 20, ["m1", "m2"]), put("relay", "publish", "request", 19, ["m1"])].join("\n"));
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

test.skipIf(!CH)("a process is one worker, alive for as long as the process says something, and the lost one is not", async () => {
  const { workers } = await forVigie(() => workerBoard(period));
  expect(workers.map(({ name, silent, stopped, memory }) => ({ name, silent, stopped, memory }))).toMatchObject([{ name: NEW, silent: false, stopped: false, memory: 100 }, { name: LOST, stopped: true }]);
  expect(workers[1]!.last).toBe(NOW - 30 * MINUTE);
  const file = await forVigie(() => workerFile({ ...period, name: NEW }));
  expect(file.memory?.some((mb) => mb === 100)).toBe(true);
  // The start of a run that ended is not a line of its own.
  expect(file.logs.map(({ kind }) => kind).toSorted()).toEqual(["", "report.build"]);
  expect({ runs: file.runs, failed: file.failed, since: file.since }).toEqual({ runs: 1, failed: 0, since: NOW - 28 * MINUTE });
});

test.skipIf(!CH)("the try that its worker lost is one try, which lasted until the task was taken back", async () => {
  const { tries, asked } = await forVigie(() => runFile({ id: "r1", env: "PRD", to: NOW }, owner));
  expect(tries).toMatchObject([
    { n: 1, start: NOW - 30 * MINUTE, ended: NOW - 28 * MINUTE, worker: LOST, failed: true, code: "LEASE_LOST" },
    { n: 2, start: NOW - 28 * MINUTE, ended: NOW - 20 * MINUTE, worker: NEW, failed: false },
  ]);
  expect(asked.facts).toEqual({ key: "2026-11" });
});

test.skipIf(!CH)("a try that starts and ends in the same millisecond is done, whichever line came first", async () => {
  for (let i = 0; i < 12; i++) expect(await forVigie(() => runFile({ id: `quick-${i}`, env: "STG", to: NOW }, owner))).toMatchObject({ state: "DONE", kind: "ping", tries: [{ failed: false, ended: NOW - 10 * MINUTE }] });
});

test.skipIf(!CH)("a job that two services say they recorded is one job of the trace, put there by the first", async () => {
  const { steps } = await forVigie(() => tracePage({ id: "order-7", env: "PRD" }));
  expect(steps.filter(({ kind }) => kind === "queue").map(({ id, parent }) => [id, parent])).toEqual([["m1", "request"], ["m2", "request"]]);
});
