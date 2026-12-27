import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CH = process.env.CLICKHOUSE_URL;
const PG = process.env.VIGIE_TEST_APP_DB;

/** What a job was asked and what it gave back are rows of the application, about its customers. Telemetry says a run exists, and no more. */
test.skipIf(!CH || !PG)("the payload and the result of a run need the right to read the application's rows", async () => {
  const id = "01a00000-0000-7000-8000-0000000000aa";
  const script = `
    const { SQL } = await import("bun");
    const pg = new SQL(process.env.VIGIE_APP_DATABASE_URL);
    await pg\`DROP TABLE IF EXISTS task\`;
    await pg\`CREATE TABLE task (id uuid PRIMARY KEY, kind text, key text, state text, "accountId" uuid, "runAt" timestamptz, payload jsonb, result jsonb)\`;
    await pg.unsafe(\`INSERT INTO task VALUES ('${id}', 'shop.pay', 'order:1', 'DONE', NULL, now(), '{"street":"ONLY-IN-THE-PAYLOAD"}', '{"receipt":"ONLY-IN-THE-RESULT"}')\`);
    const { migrate } = await import("./server/schema.ts");
    await migrate();
    const { insert } = await import("./server/lib/clickhouse.ts");
    const { config } = await import("./server/config.ts");
    const now = Date.now();
    await insert("logs", ["PRD", "STG"].map((Environment) => JSON.stringify({ Timestamp: new Date(now - 60_000).toISOString(), ServiceName: "worker", Environment, SeverityText: "info", Body: "task", LogAttributes: { kind: "task", outcome: "succeeded", "task.kind": "shop.pay", "task.id": "${id}", "task.key": "order:1", "task.attempt": "1", "taskOutcome.type": "DONE", "order.total": "42" } })).join("\\n"));
    await Bun.sleep(1200);
    const { localAccess, personAccess } = await import("./server/access/can.ts");
    const { runFile } = await import("./server/api/run-file.ts");
    const { taskRun } = await import("./server/api/tasks.ts");
    const holds = (...permissions) => ({ name: "Tom", access: personAccess({ id: "tom" }, [{ project: "default", environments: null, permissions: new Set(permissions) }]) });
    const asked = async (env, by) => (await runFile({ id: "${id}", env, to: now }, by)).asked;
    console.log(JSON.stringify({
      main: config.mainEnvironment,
      reader: await asked("PRD", holds("telemetry:read")),
      support: await asked("PRD", holds("telemetry:read", "personal-data:read", "app-data:read")),
      owner: await asked("PRD", { name: "Ada", access: localAccess() }),
      elsewhere: await asked("STG", { name: "Ada", access: localAccess() }),
      agents: JSON.stringify(await taskRun("${id}", "PRD")),
    }));
    await pg\`DROP TABLE task\`;
    process.exit(0);
  `;
  const database = process.env.CLICKHOUSE_DATABASE!;
  const child = Bun.spawn(["bun", "-e", script], { env: { ...process.env, CLICKHOUSE_DATABASE: database, VIGIE_APP_DATABASE_URL: PG!, VIGIE_MODE: "server", VIGIE_DATA_DIR: mkdtempSync(join(tmpdir(), "vigie-payload-")) }, stdout: "pipe", stderr: "inherit" });
  const out = JSON.parse((await new Response(child.stdout).text()).trim().split("\n").pop()!);
  expect(out.main).toBe("PRD");
  expect(out.reader).toMatchObject({ payload: "", result: "", withheld: true, facts: { "order.total": "42" } });
  expect(out.support).toMatchObject({ withheld: false, payload: expect.stringContaining("ONLY-IN-THE-PAYLOAD"), result: expect.stringContaining("ONLY-IN-THE-RESULT") });
  expect(out.owner).toEqual(out.support);
  // The same id in another environment is not this row.
  expect(out.elsewhere).toMatchObject({ payload: "", withheld: false });
  expect(out.agents).not.toContain("ONLY-IN-THE");
}, 40_000);
