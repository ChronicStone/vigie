/**
 * The upgrade of a real-size server of V1, there, back, and there again, with V1's own code. Needs CLICKHOUSE_URL.
 *
 *   git archive faf85ad | tar -x -C /tmp/v1 && ln -s "$PWD/node_modules" /tmp/v1/node_modules
 *   CLICKHOUSE_URL=… bun test/e2e/rehearsal.ts /tmp/v1 [millions of spans, 10]
 */
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { V1_ENV } from "../fixtures/v1/about.ts";
import secrets from "../fixtures/v1/secrets.json";
import { freePort, vigie } from "../integration/command.ts";

const [v1, millions = "10"] = process.argv.slice(2);
if (!v1) throw new Error("Give the folder of a V1 checkout.");
const CH = process.env.CLICKHOUSE_URL!;
const root = join(import.meta.dir, "../..");
const folder = mkdtempSync(join(tmpdir(), "vigie-rehearsal-"));
const [state, copies] = ["state", "copies"].map((name) => join(folder, name)) as [string, string];
for (const each of [state, copies, join(folder, "home")]) mkdirSync(each);
const FILES = ["vigie.db", "auth.db"];
const [ui, ingest] = [freePort(), freePort()];
const base = `http://127.0.0.1:${ui}`;
const database = `vigie_rehearsal_${process.pid}`;
const env = { ...process.env, ...V1_ENV, HOME: join(folder, "home"), CLICKHOUSE_DATABASE: database, VIGIE_DATA_DIR: state, VIGIE_UI_PORT: String(ui), VIGIE_INGEST_PORT: String(ingest), VIGIE_HOST: "127.0.0.1", VIGIE_PUBLIC_URL: base, VIGIE_DEFINITIONS: join(folder, "home") };

const failed: string[] = [];
const say = (text: string) => console.log(text);
function same(what: string, before: unknown, after: unknown) {
  const good = Bun.deepEquals(before, after);
  if (!good) failed.push(what);
  say(`  ${good ? "✓" : "✗"} ${what}${good ? "" : `\n      before ${JSON.stringify(before)}\n      after  ${JSON.stringify(after)}`}`);
}
async function sql<T = Record<string, unknown>>(text: string): Promise<T[]> {
  const response = await fetch(`${CH}/?${new URLSearchParams({ database, default_format: "JSON", output_format_json_quote_64bit_integers: "0", max_execution_time: "1800", max_partitions_per_insert_block: "500", max_threads: "1", max_block_size: "8192", min_insert_block_size_rows: "50000", min_insert_block_size_bytes: "20000000" })}`, { method: "POST", body: text, headers: { "X-ClickHouse-User": process.env.CLICKHOUSE_USER ?? "default", "X-ClickHouse-Key": process.env.CLICKHOUSE_PASSWORD ?? "" }, signal: AbortSignal.timeout(1_800_000) });
  const answer = await response.text();
  if (!response.ok) throw new Error(answer.slice(0, 400));
  return answer.startsWith("{") ? (JSON.parse(answer) as { data: T[] }).data : [];
}
/** A store as small as the one people run has to stop now and then. Part of a day may then be in twice: only the server is compared, with itself. */
async function fill(text: string) {
  for (let tries = 0; ; tries++) {
    try {
      return await sql(text);
    } catch (error) {
      if (tries === 20 || !String(error).includes("MEMORY_LIMIT")) throw error;
      await Bun.sleep(3000);
    }
  }
}

let server: ReturnType<typeof Bun.spawn> | undefined;
/** Seconds until it answers. */
async function start(version: "V1" | "V2") {
  const from = performance.now();
  server = version === "V1" ? Bun.spawn(["bun", "cli/vigie.ts", "start"], { cwd: v1, env, stdout: "ignore", stderr: "inherit" }) : Bun.spawn(vigie("start"), { cwd: root, env, stdout: "ignore", stderr: "inherit" });
  while (!(await fetch(`${base}/health`).then((response) => response.ok, () => false))) {
    if (server.exitCode !== null) throw new Error(`${version} stopped with ${server.exitCode}`);
    await Bun.sleep(100);
  }
  const seconds = (performance.now() - from) / 1000;
  say(`${version} answers after ${seconds.toFixed(1)} s`);
  return seconds;
}
async function stop() {
  server?.kill("SIGTERM");
  await server?.exited;
  server = undefined;
}

/** What nobody may lose, read below both versions. Whole days, so rows that expire meanwhile change nothing. */
const known = async () => ({
  rows: Object.fromEntries((await Promise.all((["spans", "logs", "metrics_gauge", "task_mirror"] as const).map(async (table) => [table, (await sql<{ n: number }>(`SELECT count() AS n FROM ${table}${table === "task_mirror" ? " FINAL" : ""}`))[0]!.n] as const)))),
  requests: await sql("SELECT Route, sum(Requests) AS n FROM req_1m GROUP BY Route ORDER BY n DESC, Route LIMIT 20"),
  statements: await sql("SELECT toString(Hash) AS hash, sum(Calls) AS n FROM query_1m GROUP BY Hash ORDER BY n DESC, Hash LIMIT 20"),
  tasks: await sql("SELECT TaskKind, sum(Attempts) AS n FROM task_1m GROUP BY TaskKind ORDER BY n DESC, TaskKind LIMIT 20"),
});
type Session = { actor: { name: string } | null };
const people = async () => ({
  session: ((await (await fetch(`${base}/api/session`, { headers: { cookie: secrets.session } })).json()) as Session).actor?.name,
  agent: (await fetch(`${base}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${secrets.tokens.reader}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).status,
  revoked: (await fetch(`${base}/api/audit`, { headers: { authorization: `Bearer ${secrets.tokens.revoked}` } })).status,
});
/** One request, as an app sends it, and the row it makes. */
async function receives(marker: string) {
  const now = String(Date.now() * 1_000_000);
  const body = { resourceLogs: [{ resource: { attributes: [{ key: "service.name", value: { stringValue: "rehearsal" } }] }, scopeLogs: [{ logRecords: [{ timeUnixNano: now, severityNumber: 9, body: { stringValue: marker } }] }] }] };
  const response = await fetch(`http://127.0.0.1:${ingest}/v1/logs`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${secrets.tokens.ingest}` }, body: JSON.stringify(body) });
  for (let i = 0; i < 50; i++) {
    if ((await sql<{ n: number }>(`SELECT count() AS n FROM logs WHERE Body = '${marker}'`))[0]!.n) return response.status;
    await Bun.sleep(200);
  }
  return `${response.status}, and nothing was stored`;
}
async function freeze() {
  // Its own expiry goes on during the hour this takes, and is not what is tested here.
  for (const table of ["spans", "logs", "metrics_gauge", "task_mirror", "req_1m", "query_1m", "task_1m"]) await sql(`SYSTEM STOP TTL MERGES ${table}`);
}

try {
  say(`\n1. A server of V1 with ${millions} million spans`);
  for (const file of FILES) copyFileSync(join(root, "test/fixtures/v1", file), join(state, file));
  const { Database } = await import("bun:sqlite");
  const auth = new Database(join(state, "auth.db"));
  auth.query('UPDATE "session" SET expiresAt = ?').run(new Date(Date.now() + 86_400_000).toISOString());
  auth.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  auth.close();
  await start("V1");
  const seeded = Bun.spawnSync(["bun", "cli/vigie.ts", "seed", "--target", `http://127.0.0.1:${ingest}`, "--key", secrets.tokens.ingest, "--env", "PRD", "--hours", "6", "--rate", "14"], { cwd: v1, env });
  if (seeded.exitCode) throw new Error(String(seeded.stderr));
  await Bun.sleep(3000);
  const [{ n }] = (await sql<{ n: number }>("SELECT count() AS n FROM spans")) as [{ n: number }];
  const times = Math.ceil((Number(millions) * 1e6) / n);
  // The same six hours, again and again over 28 days. The summaries fill themselves.
  for (const [table, at] of [["spans", "Timestamp"], ["logs", "Timestamp"], ["metrics_gauge", "TimeUnix"]] as const)
    for (let day = 1; day <= 28; day++)
      for (let copy = 0; copy < Math.ceil(times / 28); copy++) await fill(`INSERT INTO ${table} SELECT * REPLACE (${at} - toIntervalDay(${day}) - toIntervalSecond(${copy}) AS ${at}) FROM ${table} WHERE ${at} >= now() - INTERVAL 7 HOUR`);
  await fill(`INSERT INTO task_mirror (Id, Kind, State, RunAt, CreatedAt, UpdatedAt) SELECT toString(number), 'orders.ship', 'DONE', now() - number % 2000000, now() - number % 2000000, now() - number % 2000000 FROM numbers(1000000)`);
  await freeze();
  const [size] = await sql<{ disk: string; rows: number }>("SELECT formatReadableSize(sum(bytes_on_disk)) AS disk, sum(rows) AS rows FROM system.parts WHERE active AND database = currentDatabase()");
  say(`  ${size!.rows.toLocaleString("en")} rows, ${size!.disk}`);
  const [before, who] = [await known(), await people()];
  say(`  ${JSON.stringify(before.rows)} ${JSON.stringify(who)}`);
  await stop();

  say("\n2. vigie migrate --check, with this version");
  const check = Bun.spawnSync(vigie("migrate", "--check"), { cwd: root, env });
  say(String(check.stdout).trim().replace(/^/gm, "  "));
  if (check.exitCode) failed.push("migrate --check");

  say("\n3. The upgrade");
  await start("V2");
  same("every row, and every total by route, statement and job", before, await known());
  same("the person still signed in, the agent's token, and the token that was revoked", who, await people());
  same("takes in telemetry", 200, await receives("under V2"));
  // The first pass of what is too old, ten seconds after the start.
  await Bun.sleep(12_000);
  const after = await known();
  same("nothing let go by the first pass", before.rows.spans, after.rows.spans);
  await stop();

  say("\n4. Back to V1, with the copies it made");
  for (const file of FILES) {
    for (const rest of ["-wal", "-shm"]) rmSync(join(state, file + rest), { force: true });
    copyFileSync(join(state, "backups/before-upgrade", file.replace(".db", ".step-0.db")), join(state, file));
  }
  await start("V1");
  same("the same totals, and what came in under V2", { ...after, rows: { ...after.rows } }, await known());
  same("the same people", who, await people());
  same("takes in telemetry", 200, await receives("under V1 again"));
  const last = await known();
  await stop();

  say("\n5. And to V2 again");
  await start("V2");
  same("everything V1 stored in between", last, await known());
  same("the same people", who, await people());
  await stop();
} finally {
  await stop();
  await sql(`DROP DATABASE IF EXISTS ${database} SYNC`).catch((error: Error) => say(error.message));
  rmSync(folder, { recursive: true, force: true });
}
say(failed.length ? `\n${failed.length} went wrong: ${failed.join("; ")}` : "\nAll of it holds.");
process.exit(failed.length ? 1 : 0);
