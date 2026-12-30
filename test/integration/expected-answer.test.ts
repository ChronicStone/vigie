/** An answer that the app waits for, a 404 for what is not ready yet: from a real call to what Vigie counts of the provider. */
import { beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
import { providerBoard, providerPage } from "../../server/api/providers.ts";
import { handleSent } from "../../server/app.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const root = join(import.meta.dir, "../..");
beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
}, 60_000);

test.skipIf(!CH)("keeps its status, and is in no failure of its provider", async () => {
  const vigie = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => handleSent(request, "127.0.0.1") });
  const app = Bun.spawn(["node", "--import", "@vigiejs/sdk/register", join(root, "test/fixtures/expected.mjs")], { cwd: root, env: { PATH: process.env.PATH, NODE_ENV: "production", VIGIE_URL: vigie.url.href, VIGIE_SERVICE: "shop" }, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  const wrong = await new Response(app.stderr).text();
  expect([await app.exited, wrong]).toEqual([0, ""]);
  await flushAll();
  await vigie.stop(true);

  const calls = await query<{ operation: string; status: number; failed: boolean; environment: string; host: string }>("SELECT Operation AS operation, Status AS status, toBool(Failed) AS failed, Environment AS environment, Host AS host FROM provider_calls ORDER BY operation");
  expect(calls.map(({ operation, status, failed }) => [operation, status, failed])).toEqual([["events.get", 404, false], ["insights.get", 404, false], ["insights.get", 404, false], ["mails.get", 404, true], ["stats.get", 404, false]]);
  const scope = { env: calls[0]!.environment, from: Date.now() - 3_600_000, to: Date.now() + 60_000 };
  const page = await providerPage({ ...scope, host: "127.0.0.1" });
  expect(page).toMatchObject({ calls: 3, failed: 1, codes: [{ status: 404, n: 3, failed: 1 }] });
  const { providers } = await providerBoard(scope);
  // One name on two addresses: a list says which is which.
  expect(providers.map(({ host, name, shared, calls, failed }) => ({ host, name, shared, calls, failed })).toSorted((a, b) => a.host.localeCompare(b.host))).toEqual([{ host: "127.0.0.1", name: "Mail", shared: true, calls: 3, failed: 1 / 3 }, { host: "Mail", name: "Mail", shared: true, calls: 2, failed: 0 }]);
  expect(db.query("SELECT message FROM issues").all()).toEqual([]);
  // What the provider's client threw stays in the app.
  expect(JSON.stringify(await query("SELECT * FROM spans"))).not.toContain("ann@");
}, 60_000);
