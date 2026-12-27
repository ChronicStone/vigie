/** Vigie knows the application of one project, in one environment. An agent that works in another place must never act on it: job 42 of staging is not job 42 of production. */
import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { reading, readingOf } from "../../server/access/reading.ts";
import { projectNamed } from "../../server/access/store.ts";
import { type Actor } from "../../server/api/http.ts";
import { config } from "../../server/config.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { ACTIONS } from "../../server/mcp/catalogue/actions.ts";
import { type Call } from "../../server/mcp/tool.ts";
import { migrate } from "../../server/schema.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { addProject, owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const actor: Actor = { ...owner, id: "ada", through: "app" };
const args = { ids: ["42"], why: "Sent twice" };
let app: ReturnType<typeof Bun.serve>;
let asked: string[] = [];

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  addProject("two");
  authDb.exec(`INSERT OR IGNORE INTO "user" (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('ada', 'Ada', 'ada@shop.test', 1, 0, 0)`);
  authDb.exec(`INSERT INTO "account" (id, accountId, providerId, userId, accessToken, createdAt, updatedAt) VALUES ('ada-app', 'ada', 'app', 'ada', 'a-token', 0, 0)`);
  app = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => (asked.push(new URL(request.url).pathname), Response.json({ ok: true })) });
  Object.assign(config, { appApiUrl: `http://127.0.0.1:${app.port}` });
  const run = (Project: string, Environment: string) => ({ Timestamp: new Date(Date.now() - 600_000).toISOString(), ServiceName: "worker", Project, Environment, SeverityText: "info", TraceId: "a", LogAttributes: { "task.id": "42", "task.kind": "mail.send", action: "task.attempt", outcome: "failed", "taskOutcome.type": "FAIL" } });
  await insert("logs", [run("", config.mainEnvironment), run("", "ELSEWHERE"), run("two", config.mainEnvironment)].map((row) => JSON.stringify(row)).join("\n"));
}, 60_000);
beforeEach(() => void (asked = []));
afterAll(async () => {
  if (!CH) return;
  await app.stop(true);
  await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

const cancel = ACTIONS.find(({ name }) => name === "jobs.cancel")! as unknown as { change(input: typeof args, call: Call): Promise<unknown>; run(input: typeof args, call: Call): Promise<unknown> };
function inPlace<T>(name: string, environment: string, does: (call: Call) => Promise<T>) {
  const { id: project, dataKey } = projectNamed(authDb, name)!;
  return reading(readingOf(actor.access, { id: project, dataKey }), () => does({ actor, project, environment } as Call));
}

test.skipIf(!CH)("where the application is, a job is cancelled there", async () => {
  await inPlace("default", config.mainEnvironment, (call) => cancel.run(args, call));
  expect(asked).toEqual(["/v1/tasks/42/actions/cancel"]);
});
for (const [name, project, environment] of [["another environment", "default", "ELSEWHERE"], ["another project", "two", config.mainEnvironment]] as const)
  test.skipIf(!CH)(`in ${name}, nobody is asked to agree and nothing is done`, async () => {
    expect(await inPlace(project, environment, (call) => cancel.change(args, call)).catch(String)).toContain("Vigie acts only on job runs of");
    expect(await inPlace(project, environment, (call) => cancel.run(args, call)).catch(String)).toContain("Vigie acts only on job runs of");
    expect(asked).toEqual([]);
  });
