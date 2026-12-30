/** A job of an outbox that throws is said twice, on its run and by the logger of the app: from a real app to what Vigie counts, it is one problem. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { handleSent } from "../../server/app.ts";
import { config } from "../../server/config.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const adonis = join(import.meta.dir, "../../packages/adonis");
beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

test.skipIf(!CH)("the run has the error, and the line of the logger adds no second problem", async () => {
  const vigie = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => handleSent(request, "127.0.0.1") });
  const app = Bun.spawn(["node", join(adonis, "test/fixtures/outbox/main.js")], { cwd: adonis, env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_URL: vigie.url.href, IS_WORKING: "1" }, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  const wrong = await new Response(app.stderr).text();
  expect([await app.exited, wrong]).toEqual([0, ""]);
  await flushAll();
  await vigie.stop(true);

  const said = await query<{ type: string; code: string }>("SELECT coalesce(nullIf(LogAttributes['error.name'], ''), LogAttributes['exception.type']) AS type, LogAttributes['error.code'] AS code FROM logs WHERE position(toString(LogAttributes), 'No such printer') > 0");
  expect(said).toEqual(Array.from({ length: 2 }, () => ({ type: "TypeError", code: "E_PRINTER" })));
  const problems = db.query("SELECT name, message, events FROM issues ORDER BY name").all();
  expect(problems).toEqual([{ name: "RangeError", message: "The board is away", events: 2 }, { name: "TypeError", message: "No such printer", events: 1 }]);
}, 60_000);
