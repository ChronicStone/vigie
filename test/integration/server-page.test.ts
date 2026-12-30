import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type serverPage } from "../../server/api/server-page.ts";
import { type shell } from "../../server/api/shell.ts";

/** Settings, Server: the page to look at when something is wrong. A real ClickHouse behind a door, asked while it is open, then shut, then open again. */
const CH = process.env.CLICKHOUSE_URL;
const [database, dataDir] = [`vigie_page_${process.pid}`, mkdtempSync(join(tmpdir(), "vigie-page-"))];
const who = { "x-clickhouse-user": process.env.CLICKHOUSE_USER ?? "default", "x-clickhouse-key": process.env.CLICKHOUSE_PASSWORD ?? "" };

afterAll(async () => {
  if (CH) await fetch(`${CH}/`, { method: "POST", body: `DROP DATABASE IF EXISTS ${database} SYNC`, headers: who });
  rmSync(dataDir, { recursive: true, force: true });
});

const ASKED = `
  const said = {};
  const { migrate } = await import("./server/schema.ts");
  const { loadExtensions } = await import("./server/extensions/index.ts");
  const { accept, flushAll, ingestStats, sayAside, startPipeline, stopPipeline } = await import("./server/ingest/pipeline.ts");
  const { serverPage } = await import("./server/api/server-page.ts");
  const { shell } = await import("./server/api/shell.ts");
  const { localAccess } = await import("./server/access/can.ts");
  const { fitTheStore } = await import("./server/lib/clickhouse.ts");
  await migrate();
  await fitTheStore();
  await loadExtensions();
  startPipeline();
  const ask = (now) => serverPage({ id: "ada", name: "Ada", through: "app", access: localAccess() }, now);
  const frame = async () => { const start = Date.now(); return { ...(await shell({ env: "DEV" }, { id: "ada", name: "Ada", through: "app", access: localAccess() })), took: Date.now() - start }; };
  const at = (ago = 0) => String(Date.now() - ago) + "000000";
  const resource = { attributes: [{ key: "service.name", value: { stringValue: "shop" } }] };
  const logs = (n, ago) => accept("logs", { resourceLogs: [{ resource, scopeLogs: [{ logRecords: Array.from({ length: n }, (_, i) => ({ timeUnixNano: at(ago), severityText: "INFO", body: { stringValue: "row " + i } })) }] }] });
  logs(50, 5 * 60_000);
  accept("metrics", { resourceMetrics: [{ resource, scopeMetrics: [{ metrics: [{ name: "sizes", histogram: { dataPoints: Array.from({ length: 24 }, (_, i) => ({ timeUnixNano: at(), count: i % 2 ? 1 : -5, sum: 1 })) } }] }] }] });
  // What a counter had before is read first.
  for (let i = 0; i < 100 && ingestStats.refused < 12; i++) await Bun.sleep(100);
  await flushAll();
  sayAside({ of: "one.taken", table: "logs", rows: 120, why: "Code: 252. DB::Exception: Too many partitions for single INSERT block" }, "one.refused");
  said.open = await ask();
  await fetch(process.env.DOOR + "/slow");
  said.slowFrame = await frame();
  await fetch(process.env.DOOR + "/open");
  await Bun.sleep(4500);
  said.frame = await frame();
  await fetch(process.env.DOOR + "/shut");
  said.shutFrame = await frame();
  logs(30);
  await flushAll();
  said.shut = await ask();
  said.later = await ask(Date.now() + 10 * 60_000);
  try { await serverPage({ id: "bo", name: "Bo", through: "app", access: { ...localAccess(), allowances: [{ project: null, environments: null, permissions: new Set(["telemetry:read", "project:manage"]) }] } }); } catch (error) { said.refused = error.status; }
  await fetch(process.env.DOOR + "/open");
  for (let i = 0; i < 100 && (said.back = await ask()).waiting; i++) await Bun.sleep(100);
  await stopPipeline();
  console.log("SAID" + JSON.stringify(said));
  process.exit(0);
`;

type Page = Awaited<ReturnType<typeof serverPage>>;
type Frame = Awaited<ReturnType<typeof shell>> & { took: number };
let said: Record<"open" | "shut" | "later" | "back", Page> & Record<"frame" | "slowFrame" | "shutFrame", Frame> & { refused: number };

describe.skipIf(!CH)("the server's own page", () => {
  beforeAll(async () => {
    let now = "/open";
    const door = Bun.serve({
      port: 0, hostname: "127.0.0.1",
      async fetch(request) {
        const { pathname, search } = new URL(request.url);
        if (["/shut", "/open", "/slow"].includes(pathname)) return (now = pathname), new Response();
        if (now === "/slow") await Bun.sleep(4000);
        if (now === "/shut") return new Response("Code: 999. away", { status: 503 });
        const body = await request.text();
        return fetch(`${CH}${pathname}${search}`, { method: request.method, headers: who, ...(body && { body }) });
      },
    });
    mkdirSync(join(dataDir, "definitions"));
    writeFileSync(join(dataDir, "definitions", "late.ts"), 'import "./not-there.ts";\n');
    mkdirSync(join(dataDir, "backups", "2026-12-14T03-00-00-000Z"), { recursive: true });
    writeFileSync(join(dataDir, "backups", "2026-12-14T03-00-00-000Z", "auth.db"), "");
    // This one stopped before its end.
    mkdirSync(join(dataDir, "backups", "2026-12-15T03-00-00-000Z"));
    mkdirSync(join(dataDir, "backups", "before-upgrade"));
    const run = Bun.spawn(["bun", "--no-env-file", "-e", ASKED], {
      env: { ...process.env, DOOR: String(door.url).slice(0, -1), VIGIE_MODE: "local", VIGIE_DATA_DIR: dataDir, VIGIE_DEFINITIONS: join(dataDir, "definitions"), VIGIE_REPLAY_MS: "200", CLICKHOUSE_URL: String(door.url).slice(0, -1), CLICKHOUSE_DATABASE: database },
      stdout: "pipe", stderr: process.env.SHOW ? "inherit" : "ignore",
    });
    const line = (await new Response(run.stdout).text()).split("\n").find((one) => one.startsWith("SAID"));
    void door.stop(true);
    expect(line).toBeDefined();
    said = JSON.parse(line!.slice(4));
  }, 60_000);

  test("while all is well: what arrives, what was refused and why, and the room", () => {
    const { store, arrived, waiting, refused, room, runs, backup, broken } = said.open;
    expect({ store, waiting }).toEqual({ store: "there", waiting: null });
    expect(arrived!.values).toHaveLength(24 * 60 - 1);
    expect(arrived!.values.at(-5)! + arrived!.values.at(-6)!).toBe(50);
    // The first came while Vigie started, and is kept in a file of its own.
    // Both came at nearly the same moment, and the last is shown first.
    expect(refused.toSorted((one, other) => one.kind.localeCompare(other.kind))).toEqual([{ kind: "logs", why: "days", n: 120, last: expect.any(Number) }, { kind: "metrics", why: "number", n: 12, last: expect.any(Number) }]);
    expect(room.store!.of).toBeGreaterThan(room.store!.used);
    expect(room.disks.every(({ size: { used, of } }) => used > 0 && of > used)).toBe(true);
    expect(runs.store!.version).toMatch(/^\d+\.\d+/);
    // The folder an upgrade keeps for itself is no backup of somebody.
    expect(backup).toMatchObject({ last: Date.parse("2026-12-14T03:00:00Z"), late: true });
    expect(broken.definitions.map(({ file }) => file)).toEqual(["late.ts"]);
  });

  test("while ClickHouse is away, it answers all the same, with what waits and when that is full", () => {
    const { store, arrived, waiting, refused, room, runs, broken } = said.shut;
    expect({ store, arrived, runs: runs.store, room: room.store }).toEqual({ store: "away", arrived: null, runs: null, room: null });
    expect(waiting).toMatchObject({ rows: 30, fullIn: null });
    expect(refused).toHaveLength(2);
    expect(broken.definitions).toHaveLength(1);
    // A minute says too little of the pace. Ten do.
    expect(said.later.waiting!.fullIn).toBeGreaterThan(60_000);
  });

  test("once it is back, nothing waits any more", () => {
    expect(said.back).toMatchObject({ store: "there", waiting: null });
  });

  test("the frame around every page has its person, their rights and its counts, whatever ClickHouse does", () => {
    const { frame, slowFrame, shutFrame } = said;
    for (const { me, badges, pages } of [slowFrame, shutFrame]) expect({ me, badges: { ...badges, tasks: 0 }, pages }).toEqual({ me: frame.me, badges: { ...frame.badges, tasks: 0 }, pages: frame.pages });
    expect(frame.me).toMatchObject({ id: "ada", may: expect.arrayContaining(["telemetry:read"]) });
    expect({ unread: frame.unread, isPart: frame.isPart, services: frame.services }).toEqual({ unread: null, isPart: false, services: ["shop"] });
    expect(slowFrame.isPart).toBe(true);
    expect(slowFrame.took).toBeLessThan(3500);
    expect(shutFrame.took).toBeLessThan(3500);
  });

  test("only for who may see the server", () => expect(said.refused).toBe(403));
});
