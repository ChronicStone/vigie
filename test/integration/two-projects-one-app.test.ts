import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { reading, readingOf } from "../../server/access/reading.ts";
import { projectNamed } from "../../server/access/store.ts";
import { bulkDryRun, bulkRun } from "../../server/api/bulk.ts";
import { type Actor } from "../../server/api/http.ts";
import { actionsHere, taskAction } from "../../server/api/tasks.ts";
import { config } from "../../server/config.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { auditPage } from "../../server/state/audit.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { addProject, owner, startAccounts } from "../support/new-server.ts";

/** Two projects name an environment alike, and each has a run 42. The application is the one of the first. */
const CH = process.env.CLICKHOUSE_URL;
const env = config.mainEnvironment;
const NOW = Date.now();
const period = { env, from: NOW - 3_600_000, to: NOW };
const before = { appApiUrl: config.appApiUrl, oidcIssuer: config.auth.oidcIssuer };
const actor: Actor = { ...owner, id: "ada", through: "app" };
let app: ReturnType<typeof Bun.serve>;
let asked: string[] = [];

const failed = (Project: string, Environment = env) => JSON.stringify({ Timestamp: new Date(NOW - 600_000).toISOString(), ServiceName: "worker", Project, Environment, SeverityText: "info", TraceId: `run-${Project}`, LogAttributes: { "task.id": "42", "task.kind": "mail.send", action: "task.attempt", outcome: "failed", "taskOutcome.type": "FAIL", "taskOutcome.code": "X" } });
const wentWell = failed("").replaceAll('"42"', '"43"').replace('"outcome":"failed"', '"outcome":"succeeded"').replace('"FAIL"', '"DONE"');
const inside = <T>(project: string, run: () => T) => {
  const { id, dataKey } = projectNamed(authDb, project)!;
  return reading(readingOf(actor.access, { id, dataKey }), run);
};
/** What came of it: nothing, or the refusal. */
const answerOf = (run: () => unknown) => Promise.try(run).then(() => "done", (error: unknown) => String(error));

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  addProject("two");
  authDb.exec(`INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('ada', 'Ada', 'ada@shop.test', 1, 0, 0)`);
  authDb.exec(`INSERT INTO "account" (id, accountId, providerId, userId, accessToken, createdAt, updatedAt) VALUES ('ada-app', 'ada', 'app', 'ada', 'a-token', 0, 0)`);
  app = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => { asked.push(new URL(request.url).pathname); return Response.json({ ok: true }); } });
  Object.assign(config, { appApiUrl: `http://127.0.0.1:${app.port}` });
  Object.assign(config.auth, { oidcIssuer: "http://sign-in.test" });
  await insert("logs", [failed(""), failed("two"), failed("", "STG"), wentWell].join("\n"));
}, 60_000);
beforeEach(() => { asked = []; });
afterAll(async () => {
  if (!CH) return;
  Object.assign(config, { appApiUrl: before.appApiUrl });
  Object.assign(config.auth, { oidcIssuer: before.oidcIssuer });
  await app.stop(true);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("two projects, and an application of the first only", () => {
  test("in its own project there are buttons, and they reach it", async () => {
    expect(inside("default", () => actionsHere(actor))).toMatchObject({ enabled: true, environment: env });
    expect(await answerOf(() => inside("default", () => taskAction({ id: "42", env, action: "cancel", reason: "x" }, actor)))).toBe("done");
    const { id, runs } = await inside("default", () => bulkDryRun({ ...period, action: "requeue", ids: ["42"] }, actor));
    expect(runs).toBe(1);
    inside("default", () => bulkRun({ id, reason: "x" }, actor));
    for (let i = 0; i < 100 && asked.length < 2; i++) await Bun.sleep(20);
    expect(asked).toEqual(["/v1/tasks/42/actions/cancel", "/v1/tasks/42/actions/requeue"]);
  });

  test("in the other project there is no button, and the server refuses whatever is asked", async () => {
    const lines = auditPage({}).rows.length;
    expect(inside("two", () => actionsHere(actor)).enabled).toBe(false);
    for (const action of ["requeue", "run-now", "cancel", "ignore"] as const) {
      expect(await answerOf(() => inside("two", () => taskAction({ id: "42", env, action, reason: "x" }, actor)))).toMatch(/409\|No application is connected to this project/);
      expect(await answerOf(() => inside("two", () => bulkDryRun({ ...period, action, ids: ["42"] }, actor)))).toContain("409|");
      expect(await answerOf(() => inside("two", () => bulkDryRun({ ...period, action, filter: { state: "failed" } }, actor)))).toContain("409|");
    }
    // Looked at in the first project, pressed from the second.
    const { id } = await inside("default", () => bulkDryRun({ ...period, action: "requeue", ids: ["42"] }, actor));
    expect(await answerOf(() => inside("two", () => bulkRun({ id, reason: "x" }, actor)))).toContain("409|");
    expect(db.query<{ state: string }, [string]>("SELECT state FROM bulk_actions WHERE id = ?").get(id)!.state).toBe("dry-run");
    expect(asked).toEqual([]);
    expect(auditPage({}).rows.length).toBe(lines);
  });

  test("another environment of its own project is another place too", async () => {
    expect(await answerOf(() => inside("default", () => taskAction({ id: "42", env: "STG", action: "cancel", reason: "x" }, actor)))).toContain("409|");
    expect(await answerOf(() => inside("default", () => bulkDryRun({ ...period, env: "STG", action: "cancel", ids: ["42"] }, actor)))).toContain("409|");
    expect(asked).toEqual([]);
  });

  test("one that went through is not run again because an old page still offers it", async () => {
    const press = (more = {}) => answerOf(() => inside("default", () => taskAction({ id: "43", env, action: "requeue", reason: "x", ...more }, actor)));
    expect(await press()).toContain("409|This run went through since");
    expect(asked).toEqual([]);
    // Its own page says that it finished, and offers to run it once more.
    expect(await press({ again: true })).toBe("done");
    expect(asked).toEqual(["/v1/tasks/43/actions/requeue"]);
  });

  test("without a place, nothing is asked", async () => {
    expect(await answerOf(() => reading("nothing", () => taskAction({ id: "42", env, action: "cancel", reason: "x" }, actor)))).toContain("409|");
    expect(asked).toEqual([]);
  });
});
