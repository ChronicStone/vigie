/** What a real app writes with its own logger, as Vigie keeps it: under its request, from its process, and a failure said twice is one issue. */
import { beforeAll, expect, test } from "bun:test";
import { join } from "node:path";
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

test.skipIf(!CH)("an Adonis app and its logger", async () => {
  const vigie = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: (request) => handleSent(request, "127.0.0.1") });
  const app = Bun.spawn(["node", join(root, "packages/adonis/test/fixtures/lines/main.ts")], { cwd: join(root, "packages/adonis"), env: { PATH: process.env.PATH, NODE_ENV: "production", HOST: "127.0.0.1", PORT: "0", VIGIE_URL: vigie.url.href }, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  const wrong = await new Response(app.stderr).text();
  expect([await app.exited, wrong]).toEqual([0, ""]);
  await flushAll();
  await vigie.stop(true);

  type Row = { says: string; level: string; kind: string; trace: string; instance: string; service: string; fields: Record<string, string> };
  const rows = await query<Row>("SELECT Body AS says, SeverityText AS level, Kind AS kind, TraceId AS trace, InstanceId AS instance, ServiceName AS service, LogAttributes AS fields FROM logs ORDER BY Timestamp");
  const [requests, lines] = [rows.filter(({ kind }) => kind === "request"), rows.filter(({ fields }) => fields.logger)];
  const under = (path: string) => requests.find(({ fields }) => fields.path === path)!;
  expect(requests.map(({ fields }) => fields.path).toSorted()).toEqual(["/broken", "/job", "/pay", "/taken"]);
  expect(lines.find(({ says }) => says === "paid by card")).toMatchObject({ level: "info", trace: under("/pay").trace, instance: under("/pay").instance, service: "shop-api", fields: { logger: "shop", order: "7", "card.last": "4242" } });
  expect(lines.find(({ says }) => says === "open")).toMatchObject({ trace: "" });
  // None of them is taken for a request or a run.
  expect(lines.filter(({ kind }) => ["request", "task"].includes(kind))).toEqual([]);
  expect(JSON.stringify(rows)).not.toMatch(/Lovelace|health check|hidden by/);
  expect(db.query("SELECT message FROM issues").all()).toEqual([{ message: "No stock" }]);
}, 60_000);
