/** Dashboards on a real store: an afternoon of a small shop. Everything here is invented. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { localAccess, personAccess } from "../../server/access/can.ts";
import type { Permission } from "../../server/access/permissions.ts";
import { reading, readingOf } from "../../server/access/reading.ts";
import { board, boardGlance } from "../../server/api/boards.ts";
import { dashboard, saveDashboard } from "../../server/api/dashboards.ts";
import type { Actor } from "../../server/api/http.ts";
import { metricsHere } from "../../server/boards/catalog.ts";
import { draw } from "../../server/boards/draw.ts";
import { type AskTile, type Look, type Tile, tilesOf } from "../../server/boards/board.ts";
import { leaves } from "../../server/boards/sheet.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { chartAsRows } from "../../server/mcp/charts.ts";
import { migrate } from "../../server/schema.ts";
import type { AskJson } from "../../sdk/json/index.ts";
import { startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const HOUR = 3_600_000;
const NOW = Date.now();
const by: Actor = { id: "ada", name: "Ada", through: "app", access: localAccess() };
const reader: Actor = { id: "mina", name: "Mina", through: "app", access: personAccess({ userId: "mina" }, [{ project: "default", environments: null, permissions: new Set(["telemetry:read"]) }]) };
const as = <T>(run: () => T) => reading("everything", run);
/** Off every round minute, as a real period is. */
const period = { env: "PRD", from: NOW - 6 * HOUR + 17_300, to: NOW };

const time = (at: number) => `'${new Date(at).toISOString().slice(0, 23).replace("T", " ")}'`;
const request = (at: number, route: string, status: number, ms: number) => `(${time(at)}, 'PRD', 'shop-api', 'v7', map('method', 'GET', 'route.pattern', '${route}', 'status', '${status}', 'durationMs', '${ms}', 'outcome', '${status >= 500 ? "failed" : "succeeded"}'))`;
const every = (seconds: number, from: number, to: number) => Array.from({ length: Math.floor((to - from) / (seconds * 1000)) }, (_, i) => from + i * seconds * 1000);

beforeAll(async () => {
  if (!CH) return;
  await startAccounts();
  await migrate();
  const from = NOW - 7 * HOUR;
  const lines = [...every(41, from, NOW).map((at, i) => request(at, "/cart", 200, 20 + (i % 7) * 30)), ...every(97, from, NOW).map((at) => request(at, "/checkout", at > NOW - 0.4 * HOUR ? 500 : 200, 900)), request(NOW - 1, "/cart", 200, 20)];
  await exec(`INSERT INTO logs (Timestamp, Environment, ServiceName, ServiceVersion, LogAttributes) VALUES ${lines.join(", ")}`);
}, 60_000);
afterAll(async () => { if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false }); });

const count: AskJson = { from: "requests", measure: "count" };
const chart = (look: Look, ask: AskJson = count, more: Partial<AskTile> = {}): AskTile => ({ id: "x", title: "Requests", as: look, ask, ...more });
const sum = (values: readonly (number | null)[]) => values.reduce<number>((all, value) => all + (value ?? 0), 0);

describe.skipIf(!CH)("a dashboard", () => {
  const drawn = async (tile: Tile, at = period) => (await as(() => draw(tile, at, by))).drawing;

  test("says one number for one period, in its figure, its bars, its lines, its list and its table", async () => {
    for (const at of [period, { ...period, from: NOW - HOUR + 7_100 }, { ...period, from: NOW - 5 * HOUR, to: NOW - 2.4 * HOUR + 333 }]) {
      const figure = await drawn(chart("number"), at);
      if (figure.is !== "number") throw new Error(figure.is);
      expect(figure.value).toBeGreaterThan(80);
      const split = { ...count, by: ["route"] };
      for (const tile of [chart("bars"), chart("lines"), chart("bars", split), chart("lines", split)]) {
        const lines = await drawn(tile, at);
        if (lines.is !== "lines") throw new Error(lines.is);
        const [all, ...parts] = lines.lines.map(({ values }) => sum(values));
        expect(tile.ask.by && !lines.whole ? sum([all!, ...parts]) : all).toBe(figure.value!);
        if (lines.whole) expect(sum(parts)).toBe(figure.value!);
      }
      for (const look of ["top", "table"] as const) {
        const list = await drawn(chart(look, split), at);
        if (list.is !== "list") throw new Error(list.is);
        expect(sum(list.rows.map(({ value }) => value))).toBe(figure.value!);
        if (look === "table") expect(sum(list.rows.map(({ share }) => share ?? 0))).toBeCloseTo(1, 6);
      }
      const spread = await drawn(chart("spread", { from: "requests", measure: { p95: "duration" } }), at);
      if (spread.is !== "spread") throw new Error(spread.is);
      expect(sum(spread.moments.flat())).toBe(figure.value!);
    }
  });

  test("how many different ones is asked of each bar, never made of others", async () => {
    const routes: AskJson = { from: "requests", measure: { uniq: "route" } };
    const bars = await drawn(chart("bars", routes));
    if (bars.is !== "lines") throw new Error(bars.is);
    expect(bars).toMatchObject({ adds: false, highest: true, grows: true });
    // The bar of now is there, though its step still goes on. In a line it would only seem to fall.
    const line = await drawn(chart("lines", routes));
    if (line.is !== "lines") throw new Error(line.is);
    expect(bars.lines[0]!.values.at(-1)).toBeGreaterThan(0);
    expect(line.lines[0]!.values.at(-1)).toBe(null);
    expect(bars.lines[0]!.whole).toBe(2);
    // On the narrowest tile a bar still has its own room: 9 pixels each.
    expect(bars.lines[0]!.values.length).toBeLessThanOrEqual(26);
    expect(new Set(bars.lines[0]!.values.slice(1, -1))).toEqual(new Set([2]));
    expect(await drawn(chart("lines", { from: "requests", measure: { avg: "duration" } }))).not.toHaveProperty("highest");
  });

  test("is made from the catalog: by its keys, with its words, and one of thousands is found by typing", async () => {
    const { metrics } = await as(() => metricsHere(period, by));
    const requests = metrics.find(({ key }) => key === "all:requests")!;
    expect(requests).toMatchObject({ label: "Requests", description: "One for each request your apps answered.", group: { label: "Collected by Vigie" } });
    expect(requests.fields.find(({ id }) => id === "route")).toMatchObject({ use: "split", names: ["method", "route"] });
    // Nothing was heard of these.
    expect(metrics.map(({ key }) => key)).not.toContain("all:clicks");
    const ask: AskJson = { from: "all:requests", measure: "count", by: ["method", "route"] };
    expect(await drawn(chart("top", ask))).toEqual(await drawn(chart("top", { ...ask, from: "requests" })));
    const typed = await as(() => metricsHere({ ...period, q: "answered" }, by));
    expect(typed.metrics.map(({ key }) => key)).toEqual(["all:requests"]);
    const held = await as(() => metricsHere({ ...period, q: "nothing is called this", keys: ["all:requests"] }, by));
    expect(held.metrics.map(({ key }) => key)).toEqual(["all:requests"]);
  });

  test("turns red when failures rise, and not because there are some", async () => {
    const failed = (look: Look, at = period) => drawn(chart(look, { ...count, where: [{ outcome: "failed" }] }), at);
    expect(await failed("number")).toMatchObject({ bad: true });
    expect(await drawn(chart("number"))).toMatchObject({ bad: false });
    expect(await failed("number", { ...period, to: NOW - HOUR })).toMatchObject({ value: 0, bad: false });
  });

  test("says why a chart is empty, in its place", async () => {
    expect(await drawn(chart("lines", { from: "metric:db.client.connection.count", measure: { avg: "value" } }))).toEqual({ is: "nothing", because: "silent" });
    expect(await drawn(chart("top", { ...count, by: ["route"], where: [{ route: "/nowhere" }] }))).toEqual({ is: "nothing", because: "nothing matched" });
    expect(await drawn({ id: "s", title: "Broken", as: "bars", sql: "SELECT nothing FROM logs" })).toMatchObject({ is: "wrong" });
  });

  test("written by an agent keeps what someone asked on screen", async () => {
    const { id } = as(() => saveDashboard({ title: "Shop", rows: [{ height: 300, tiles: [{ ...chart("lines"), id: "mine", span: 8 }, { id: "s", title: "Old", span: 4, as: "table", sql: "SELECT 1" }] }] }, by));
    as(() => saveDashboard({ id, title: "Shop", widgets: [{ type: "stat", title: "New", sql: "SELECT count() AS n FROM logs WHERE $__timeFilter(Timestamp)" }] as never }, by));
    const kept = as(() => dashboard(id));
    expect(kept.sheet.map(({ h, node }) => [h, ...leaves(node).map((one) => kept.tiles[one]!.title)])).toEqual([[300, "Requests"], [132, "New"]]);
    expect(as(() => board(id, by)).mine).toBe(true);
    expect(as(() => board(id, reader)).mine).toBe(false);
    const read = await as(() => Promise.all(tilesOf(dashboard(id)).map((tile) => chartAsRows(tile, period, by))));
    expect(read[0]).toMatchObject({ says: "Requests", drawnAs: "lines", rows: expect.any(Array) });
    expect(read[0]).not.toHaveProperty("sql");
    expect(read[1]).toMatchObject({ says: "New", sql: expect.stringContaining("SELECT"), value: expect.any(Number) });
    // In the list: its first figure, and its first chart over time.
    expect(await as(() => boardGlance({ id: `/dashboards/${id}`, ...period }, by))).toMatchObject({ figures: [{ title: "New", value: expect.any(Number) }], main: { is: "curve", counts: true, failing: false, values: expect.any(Array) } });
  });

  test("in the list, two people who may not read the same are never given each other's figures", async () => {
    await exec(`INSERT INTO logs (Timestamp, Environment, ServiceName) VALUES ${[1, 2, 3].map((n) => `(${time(NOW - n * 60_000)}, 'STG', 'shop-api')`).join(", ")}`);
    const { id } = as(() => saveDashboard({ title: "Everywhere", rows: [{ tiles: [{ id: "n", title: "Lines", as: "number", sql: "SELECT count() AS n FROM logs WHERE $__timeFilter(Timestamp)", span: 12 }] }] }, by));
    const lines = async (reads: string[] | null) => {
      const who: Actor = { ...reader, access: personAccess({ userId: "mina" }, [{ project: "default", environments: reads && new Set(reads), permissions: new Set<Permission>(["telemetry:read", "personal-data:read"]) }]) };
      return (await reading(readingOf(who.access, { id: "default", dataKey: "" }), () => boardGlance({ id: `/dashboards/${id}`, ...period, env: "STG" }, who))).figures[0]?.value;
    };
    const all = await lines(null);
    expect(all).toBeGreaterThan(80);
    expect(await lines(["STG"])).toBe(3);
    expect(await lines(null)).toBe(all!);
    expect(await lines(["PRD", "STG"])).toBe(all!);
  });

  test("a dashboard is known by the drawing it opens with: who has most, and how many of each size", async () => {
    const glanceOf = async (first: Tile) => { const { id } = as(() => saveDashboard({ title: `Glance ${first.as}`, rows: [{ tiles: [{ ...first, span: 12 }] }] }, by)); return as(() => boardGlance({ id: `/dashboards/${id}`, ...period }, by)); };
    expect((await glanceOf(chart("top", { ...count, by: ["route"] }))).main).toMatchObject({ is: "list", rows: expect.any(Array) });
    // So small, a drawing has no room to say that its last one is not over.
    const routes = (await glanceOf(chart("bars", { from: "requests", measure: { uniq: "route" }, where: [{ route: ["/cart", "/checkout"] }] }))).main;
    expect(routes).toMatchObject({ is: "curve" });
    if (routes?.is === "curve") expect(routes.values.at(-1)).toBe(2);
    const { main } = await glanceOf(chart("spread", { from: "requests", measure: { p95: "duration" } }));
    expect(main).toMatchObject({ is: "sizes", moments: expect.any(Array), slow: expect.any(Number) });
  });

  test("runs no SQL that nobody wrote down, for someone who may not write any", async () => {
    const typed: Tile = { id: "t", title: "Typed", as: "table", sql: "SELECT Body FROM logs" };
    await expect(as(() => draw(typed, period, reader))).rejects.toThrow();
    expect(() => as(() => saveDashboard({ title: "Mine", rows: [{ tiles: [{ ...typed, span: 12 }] }] }, reader))).toThrow();
  });
});
