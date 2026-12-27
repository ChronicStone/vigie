/** An agent acts on a job as the person it works for, with that person's own sign-in: only with the right to, and after their yes. */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { agentAccess, personAccess, serviceAccess } from "../../server/access/can.ts";
import { type ProjectPermission } from "../../server/access/permissions.ts";
import { type Access } from "../../server/access/types.ts";
import { type Actor } from "../../server/api/http.ts";
import { migrateAuth } from "../../server/auth.ts";
import { appTokenOf, callAppApi } from "../../server/api/tasks.ts";
import { config } from "../../server/config.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { call } from "../../server/mcp/gate.ts";
import { runAction } from "../../server/mcp/tools/more.ts";
import { migrate } from "../../server/schema.ts";
import { decide } from "../../server/state/approvals.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const before = { appApiUrl: config.appApiUrl, oidcIssuer: config.auth.oidcIssuer };
let app: ReturnType<typeof Bun.serve>;
let asked: { path: string; as: string | null }[] = [];

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  authDb.query("INSERT OR IGNORE INTO environment (project_id, key, label, protected, position) VALUES ('default', ?, 'Shop', 1, 9)").run(config.mainEnvironment);
  for (const id of ["ada", "bob"]) authDb.query(`INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)`).run(id, id, `${id}@shop.test`);
  authDb.exec(`INSERT INTO "account" (id, accountId, providerId, userId, accessToken, createdAt, updatedAt) VALUES ('ada-app', 'ada', 'app', 'ada', 'token-of-ada', 0, 0)`);
  app = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => (asked.push({ path: new URL(request.url).pathname, as: request.headers.get("authorization") }), Response.json({ ok: true })) });
  Object.assign(config, { appApiUrl: `http://127.0.0.1:${app.port}` });
  Object.assign(config.auth, { oidcIssuer: "http://sign-in.test" });
  await insert("logs", JSON.stringify({ Timestamp: new Date(Date.now() - 600_000).toISOString(), ServiceName: "worker", Environment: config.mainEnvironment, SeverityText: "info", TraceId: "a", LogAttributes: { "task.id": "42", "task.kind": "mail.send", action: "task.attempt", outcome: "failed", "taskOutcome.type": "FAIL" } }));
}, 60_000);
beforeEach(() => { asked = []; db.query("DELETE FROM approval").run(); });
afterAll(async () => {
  if (!CH) return;
  Object.assign(config, { appApiUrl: before.appApiUrl });
  Object.assign(config.auth, { oidcIssuer: before.oidcIssuer });
  await app.stop(true);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

const holding = (...permissions: ProjectPermission[]) => ({ project: "default", environments: null, permissions: new Set(permissions) });
let agents = 0;
function agentOf(userId: string, ...permissions: ProjectPermission[]): Actor {
  const grantId = `connection-${++agents}`;
  const rights = [holding("telemetry:read", ...permissions)];
  return { id: grantId, name: "Assistant", through: "mcp", access: agentAccess({ userId, grantId, clientId: "c" }, rights, rights) };
}
const person = (id: string): Actor => ({ id, name: id, through: "app", access: personAccess({ userId: id }, [holding("telemetry:read", "tasks:act")]) });
const cancel = async (by: Actor) => JSON.parse((await call(runAction, { name: "jobs.cancel", arguments: { ids: ["42"], why: "Sent twice" }, environment: config.mainEnvironment }, by)).text) as { data?: any; error?: { says: string; because?: string } };
const waiting = () => db.query<{ id: string }, []>("SELECT id FROM approval WHERE status = 'waiting'").all();

test.skipIf(!CH)("after the person's yes, the application is asked once, as that person", async () => {
  const agent = agentOf("ada", "tasks:act");
  await cancel(agent);
  decide({ id: waiting()[0]!.id, yes: true }, person("ada"));
  expect((await cancel(agent)).error).toBeUndefined();
  expect(asked).toEqual([{ path: "/v1/tasks/42/actions/cancel", as: "Bearer token-of-ada" }]);
});
test.skipIf(!CH)("while the yes is waiting, the application is never asked", async () => {
  const agent = agentOf("ada", "tasks:act");
  for (let i = 0; i < 2; i++) expect((await cancel(agent)).error?.because).toBe("waiting for approval");
  expect(asked).toEqual([]);
});
test.skipIf(!CH)("without the right to act on jobs, nobody is asked anything, whoever the agent works for", async () => {
  const agent = agentOf("ada");
  expect((await cancel(agent)).error?.says).toContain("needs this right");
  expect(await callAppApi(agent, "/v1/tasks/42/actions/cancel", {}).catch(String)).not.toContain("sign-in");
  expect(waiting()).toEqual([]);
  expect(asked).toEqual([]);
});
test.skipIf(!CH)("an agent of someone who never signed in with the application acts as nobody else", async () => {
  const agent = agentOf("bob", "tasks:act");
  await cancel(agent);
  decide({ id: waiting()[0]!.id, yes: true }, person("bob"));
  expect(JSON.stringify(await cancel(agent))).toContain("sign-in");
  expect(asked).toEqual([]);
});
test.skipIf(!CH)("an agent hears that a run went through before the person is asked to run it again", async () => {
  await insert("logs", JSON.stringify({ Timestamp: new Date(Date.now() - 300_000).toISOString(), ServiceName: "worker", Environment: config.mainEnvironment, SeverityText: "info", TraceId: "b", LogAttributes: { "task.id": "77", "task.kind": "mail.send", action: "task.attempt", outcome: "succeeded", "taskOutcome.type": "DONE" } }));
  const requeue = async (ids: string[]) => (await call(runAction, { name: "jobs.requeue", arguments: { ids, why: "The customer lost it" }, environment: config.mainEnvironment }, agentOf("ada", "tasks:act"))).text;
  expect(await requeue(["42", "77"])).toContain("run:77 went through");
  expect(waiting()).toEqual([]);
  expect(await requeue(["42"])).toContain("waiting for approval");
  expect(asked).toEqual([]);
});
test.skipIf(!CH)("a run that a silent worker holds never ended a try, and can be handed over", async () => {
  await insert("logs", JSON.stringify({ Timestamp: new Date(Date.now() - 1_500_000).toISOString(), ServiceName: "worker", Environment: config.mainEnvironment, SeverityText: "info", LogAttributes: { "task.id": "88", "task.key": "order_7781", operation: "task.parcelo.ship", action: "task.started" } }));
  const agent = agentOf("ada", "tasks:act");
  const requeue = async () => (await call(runAction, { name: "jobs.requeue", arguments: { ids: ["88"], why: "worker-1 is free" }, environment: config.mainEnvironment }, agent)).text;
  expect(await requeue()).toContain("waiting for approval");
  const [{ id, summary }] = db.query<{ id: string; summary: string }, []>("SELECT id, summary FROM approval").all() as [{ id: string; summary: string }];
  expect(summary).toContain("Requeue parcelo.ship order_7781");
  decide({ id, yes: true }, person("ada"));
  await requeue();
  expect(asked.map(({ path }) => path)).toEqual(["/v1/tasks/88/actions/requeue"]);
});
test.skipIf(!CH)("a person acts with their own sign-in, and an API key with nobody's", async () => {
  expect(appTokenOf(person("ada"))).toBe("token-of-ada");
  // Kept in the open by an older version, and sealed when this one starts.
  await migrateAuth();
  expect(authDb.query("SELECT accessToken FROM account WHERE id = 'ada-app'").get()).toEqual({ accessToken: expect.stringMatching(/^sealed:/) });
  expect(appTokenOf(person("ada"))).toBe("token-of-ada");
  const key = (access: Access): Actor => ({ id: "ada", name: "Deploys", through: "api", access });
  expect(() => appTokenOf(key(serviceAccess({ accountId: "ada", tokenId: "ada" }, [holding("tasks:act")], holding("tasks:act"))))).toThrow("API key");
});
