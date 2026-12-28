import { asBefore, inKeys } from "../../server/boards/names.ts";
import { describe, expect, test } from "bun:test";
import { hasRisen, limitsFor } from "../../server/boards/draw.ts";
import { type AskTile, boardOf, boardOfBlocks, type InRow, panelOf, readDefinition, type Tile, tileOfPanel, tilesOf } from "../../server/boards/board.ts";
import { aim, draw, equally, even, fitTo, gapIn, LEAST_H, LEAST_W, leaves, letGo, neighbour, order, place, pull, remove, row, type Sheet, type Target } from "../../server/boards/sheet.ts";
import { apply, type Doc, lastDone, type Op, play, redo, type Step, taken, undo } from "../../server/boards/steps.ts";
import type { Metric } from "../../server/boards/catalog.ts";
import { ofRows } from "../../server/boards/table.ts";
import { asking, looksFor, namedAfter, tileFor } from "@web/boards/question.ts";
import { askOf, calledBy, type Choice, choiceOf, choiceOnAll, firstWay, onlyOf, showing, splitsOf, unitOf, wholeNameOf, waysOf, withSecond } from "@web/question/ask.ts";
import { exploreOf, lookIn } from "@web/boards/tile.tsx";
import { held } from "../../server/api/boards.ts";
import type { AskJson } from "../../sdk/json/index.ts";

const count: AskJson = { from: "requests", measure: "count" };
const tile = (id: string, as: Tile["as"] = "lines"): Tile => ({ id, title: id, as, ask: count });
const inRow = (id: string, span: number, as: Tile["as"] = "lines"): InRow => ({ ...tile(id, as), span });
const shown = (sheet: Sheet) => sheet.map(({ h, node }) => `${h}: ${leaves(node).join(" ")}`);

describe("a dashboard kept in rows", () => {
  test("is a sheet with the same charts, as wide and as high", () => {
    const { sheet, tiles } = boardOf([{ height: 300, tiles: [inRow("a", 8), inRow("b", 4, "top")] }, { tiles: [inRow("n", 3, "number"), inRow("m", 9, "number")] }, { tiles: [inRow("c", 12)] }]);
    expect(shown(sheet)).toEqual(["300: a b", "132: n m", "272: c"]);
    const { rects } = draw(sheet, 1212);
    expect([rects.get("a")!.w, rects.get("b")!.w, rects.get("n")!.w, rects.get("c")!.w]).toEqual([800, 400, 300, 1212]);
    expect(tiles.a).toEqual(tile("a"));
  });

  test("comes out of what V1 and Explore kept", () => {
    const board = readDefinition(JSON.stringify({ widgets: [{ type: "stat", title: "a", sql: "select 1" }, { type: "stat", title: "b", sql: "select 1" }, { type: "bars", title: "c", span: 8, sql: "select 1" }], panels: [{ title: "d", span: 6, ask: { ...count, by: ["route"], over: "auto" } }] }));
    expect(shown(board.sheet)).toEqual(["132: w0 w1", "272: w2", "272: p0"]);
    expect(tilesOf(board).map(({ title, as }) => `${title} ${as}`)).toEqual(["a number", "b number", "c bars", "d lines"]);
  });

  test("in code has one chart for each question, and keeps the place of the rest", () => {
    const board = boardOfBlocks([{ row: [{ ask: count }, { ask: { from: "tasks", measure: "count" }, title: "Jobs" }] }, { ask: { ...count, over: "auto" }, as: "bars" }, { flow: "receipt" }, { link: "x", to: ["/"] }], (from) => from);
    expect(tilesOf(board).map(({ title, as }) => `${title} ${as}`)).toEqual(["requests number", "Jobs number", "requests bars", " table"]);
    expect(board.sheet).toHaveLength(3);
  });

  test("a chart goes to the code and back without changing", () => {
    for (const as of ["lines", "bars", "area", "number", "top", "spread", "table"] as const) {
      const one: InRow = { id: "x", title: "x", span: 6, as, ask: { ...count, ...(["top", "table"].includes(as) && { by: ["route"] }) } };
      const { span, ...kept } = one;
      expect(tileOfPanel(panelOf(kept as AskTile, span), "x")).toEqual(one as never);
    }
  });
});

// ── The sheet ────────────────────────────────────────────────────────────────────────────────────────────────────────

const START = (): Sheet => [
  { id: "1", h: 132, node: row([0.25, "a"], [0.25, "b"], [0.5, "c"]) },
  { id: "2", h: 360, node: row([0.6, "d"], [0.4, { dir: "col", kids: [{ size: 0.5, node: "e" }, { size: 0.5, node: "f" }] }]) },
  { id: "3", h: 272, node: "g" },
  { id: "4", h: 240, node: equally(["h", "i"]) },
];
const W = 1208;
/** Each pixel of the sheet is in one chart, or in the air between two. */
function expectWhole(sheet: Sheet) {
  const { rects, holes, height, lines } = draw(sheet, W);
  const boxes = [...rects.values(), ...holes, ...lines];
  expect(boxes.reduce((sum, { w, h }) => sum + w * h, 0)).toBe(W * height);
  const isInside = boxes.every(({ x, y, w, h }) => w > 0 && h > 0 && x >= 0 && x + w <= W && y + h <= height);
  const charts = [...rects.values()];
  const meets = charts.some((a, i) => charts.slice(i + 1).some((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h));
  expect([isInside, meets]).toEqual([true, false]);
}

describe("the sheet", () => {
  test("the air between two charts is the one between two blocks of any page", async () => {
    const tokens = await Bun.file(new URL("../../web/src/kit/tokens.css", import.meta.url)).text();
    expect([...tokens.matchAll(/--k-between: (\d+)px/g)].map(([, wide]) => Number(wide))).toEqual([gapIn(1200), gapIn(375)]);
  });
  test("has no gap, no overlap and every chart after thousands of gestures, and each one played again gives the same", () => {
    let seed = 7;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let run = 0; run < 40; run++) {
      const from: Doc = { title: "x", sheet: START(), tiles: Object.fromEntries([..."abcdefghi"].map((id) => [id, tile(id)])) };
      const ops: Op[] = [];
      let doc = from;
      for (let i = 0; i < 60; i++) {
        const drawn = draw(doc.sheet, W);
        const ids = order(doc.sheet);
        let op: Op | null = null;
        if (rnd() < 0.5) op = { do: "size", bands: pull(doc.sheet, W, drawn.lines[Math.floor(rnd() * drawn.lines.length)]!.at, (rnd() - 0.5) * 700) };
        else {
          const lifted = rnd() < 0.8 ? [ids[Math.floor(rnd() * ids.length)]!] : ids.filter(() => rnd() < 0.3);
          const target = lifted.length ? aim(drawn, doc.sheet, W, { x: rnd() * W, y: rnd() * (drawn.height + 60) }, lifted) : null;
          if (!target) continue;
          const held = place(doc.sheet, lifted, target, { band: `n${i}`, hold: true })!;
          expectWhole(held);
          expect(order(letGo(held))).toEqual(order(place(doc.sheet, lifted, target, { band: `n${i}` })!));
          op = { do: "move", ids: lifted, at: target, band: `n${i}` };
        }
        ops.push(op);
        doc = apply(doc, op)!;
        expect(order(doc.sheet).toSorted().join("")).toBe("abcdefghi");
        expectWhole(doc.sheet);
      }
      expect(play(from, JSON.parse(JSON.stringify(ops.map((op, i) => ({ id: String(i), at: 0, op })))) as Step[]).doc.sheet).toEqual(doc.sheet);
    }
  }, 60_000);

  test("a line never squeezes a chart under its least: it pushes the next one", () => {
    const { lines } = draw(START(), W);
    const { rects } = draw(pull(START(), W, lines[0]!.at, 5000), W);
    expect([rects.get("b")!.w, rects.get("c")!.w]).toEqual([LEAST_W, LEAST_W]);
    const low = lines.find(({ id }) => id === "2.bottom")!;
    expect(draw(pull(START(), W, low.at, -5000), W).rects.get("e")!.h).toBeGreaterThanOrEqual(LEAST_H);
  });
  test("along its own row a chart keeps its width, and equal is equal", () => {
    const wide = (sheet: Sheet, id: string) => draw(sheet, 1224).rects.get(id)!.w;
    const moved = place(START(), ["c"], { beside: ["a"], side: "left" }, { band: "n" })!;
    expect(order(moved).slice(0, 3)).toEqual(["c", "a", "b"]);
    expect(wide(moved, "c")).toBe(wide(START(), "c"));
    const [first] = draw(START(), W).lines;
    expect(new Set(["a", "b", "c"].map((id) => wide(even(START(), first!.at), id)))).toEqual(new Set([400]));
  });
  test("a place is said by what is there: between, at the end of a band, under it, in exchange", () => {
    const put = (at: Target) => shown(place(START(), ["g"], at, { band: "n", h: 200 })!);
    expect(put({ beside: ["a"], side: "right" })[0]).toBe("132: a g b c");
    expect(put({ beside: ["d", "e", "f"], side: "right" })[1]).toBe("360: d e f g");
    expect(put({ beside: ["e", "f"], side: "left" })[1]).toBe("360: d g e f");
    expect(put({ under: null })[0]).toBe("200: g");
    expect(put({ swap: "d" }).slice(1, 3)).toEqual(["360: g e f", "272: d"]);
    // What it was said by is half gone, then gone.
    expect(shown(place(remove(START(), ["e"]), ["g"], { beside: ["e", "f"], side: "bottom" }, { band: "n" })!)[1]).toBe("400: d f g");
    expect(place(START(), ["g"], { beside: ["zz"], side: "left" }, { band: "n" })).toBeNull();
  });
  test("the keys find the chart on each side", () => {
    const drawn = draw(START(), W);
    expect((["left", "right", "top", "bottom"] as const).map((side) => neighbour(drawn, "e", side))).toEqual(["d", null, "c", "f"]);
  });
  test("in less room its bands are cut into rows, and lose nothing", () => {
    const narrow = fitTo(START(), 375, (id) => "abc".includes(id));
    expect(narrow.map(({ node }) => leaves(node).join(""))).toEqual(["ab", "c", "d", "e", "f", "g", "h", "i"]);
    const own = START();
    expect(fitTo(own, 1600, () => false)[1]).toBe(own[1]);
  });
});

describe("a draft", () => {
  const from: Doc = { title: "Shop", sheet: START(), tiles: Object.fromEntries([..."abcdefghi"].map((id) => [id, tile(id)])) };
  const step = (id: string, op: Op, more: Partial<Step> = {}): Step => ({ id, at: 0, op, ...more });
  const typed = (id: string, title: string) => step(id, { do: "set", id: "a", to: { title } }, { key: "title:a" });

  test("undoes and does again my own steps, and typing is one of them", () => {
    let steps = [typed("1", "P"), typed("2", "Pa"), step("3", { do: "remove", ids: ["b"] }), step("4", { do: "remove", ids: ["c"] }, { agent: "Claude" })].reduce<Step[]>(taken, []);
    expect(steps).toHaveLength(3);
    steps = undo(steps);
    expect(order(play(from, steps).doc.sheet).slice(0, 2)).toEqual(["a", "b"]);
    expect(play(from, steps).doc.tiles.c).toBeUndefined();
    expect(play(from, redo(steps)).doc.tiles.b).toBeUndefined();
    steps = undo(steps);
    expect([lastDone(steps), play(from, steps).doc.tiles.a!.title]).toEqual([undefined, "a"]);
    // Another step, and what was undone cannot come back.
    expect(taken(steps, step("5", { do: "remove", ids: ["d"] })).map(({ id }) => id)).toEqual(["4", "5"]);
  });
  test("is played on a board that someone else changed: what still means something is done, the rest is told", () => {
    const theirs = apply(from, { do: "remove", ids: ["a", "g"] })!;
    const { doc, lost } = play(theirs, [step("1", { do: "set", id: "a", to: { title: "Mine" } }), step("2", { do: "add", all: [{ tiles: [tile("new")], at: { beside: ["g"], side: "left" }, band: "n" }] }), step("3", { do: "move", ids: ["b"], at: { beside: ["d"], side: "left" }, band: "m" })]);
    expect(lost.map(({ id }) => id)).toEqual(["1"]);
    expect(order(doc.sheet)).toEqual(["c", "b", "d", "e", "f", "h", "i", "new"]);
  });
  test("two people who change something else of one chart both keep it", () => {
    const { tiles } = play(apply(from, { do: "set", id: "a", to: { title: "Theirs" } })!, [step("1", { do: "set", id: "a", to: { as: "bars", limit: 4 } }), step("2", { do: "set", id: "a", to: { limit: null } })]).doc;
    expect(tiles.a).toEqual({ ...tile("a", "bars"), title: "Theirs" });
  });
  test("without a step that was taken back", () => {
    expect(play(from, [step("1", { do: "remove", ids: ["b"] }, { agent: "Claude" }), step("2", { do: "back", ids: ["1"] })]).doc).toEqual(from);
  });
});

// ── The rail ─────────────────────────────────────────────────────────────────────────────────────────────────────────

const split = (id: string, names = [id]) => ({ id, label: id.charAt(0).toUpperCase() + id.slice(1), use: "split" as const, kind: "text" as const, unit: null, names });
const measured = (id: string, label: string, kind: "ms" | "money" | "count" | "measure", use: "sum" | "spread") => ({ id, label, kind, use, unit: null, names: [id] });
const metric = (key: string, label: string, fields: Metric["fields"]): Metric => ({ key, label, icon: "chart", description: null, owner: null, group: { id: "x", label: "X" }, fields });
const REQUESTS = metric("requests", "Requests", [measured("duration", "Duration", "ms", "spread"), split("route", ["method", "route"]), split("status")]);
const PAID = metric("order.paid", "Orders paid", [measured("total", "Total", "money", "sum"), split("route", ["method", "route"])]);
const POOL = metric("metric:pool", "Pool", [measured("value", "", "measure", "spread"), split("host", ["@host"])]);
const metrics = [REQUESTS, PAID, POOL];
const JOBS = metric("all:jobs", "Jobs", [measured("duration", "Duration", "ms", "spread"), split("job"), split("outcome")]);
test("a chart asked by the names of before is found under its key in the catalog, and goes back to Explore", () => {
  const before: AskJson = { from: "tasks", where: [{ kind: "receipts.email" }], measure: "count", by: ["outcome"] };
  const choice = choiceOf(before, [JOBS])!;
  expect(askOf(choice)).toEqual({ from: "all:jobs", where: [{ job: "receipts.email" }], measure: "count", by: ["outcome"] });
  expect(asBefore(askOf(choice))).toEqual(before);
  expect(inKeys({ from: "gauge:pool", measure: { avg: "value" } }).from).toBe("metric:pool");
  expect(choiceOf({ from: "counter:pool", measure: { avg: "value" } }, [POOL])?.metric).toBe(POOL);
});
describe("the rail", () => {
  test("says what was asked, and asks what it says", () => {
    const [, route, status] = REQUESTS.fields;
    const choices: Choice[] = [{ metric: REQUESTS, how: "count", only: [], by: route! }, { metric: REQUESTS, how: "p95 duration", only: [{ field: status!, value: "200" }, { field: route!, value: "GET /" }], by: status! }, { metric: POOL, how: "avg value", only: [], by: null }];
    for (const choice of choices) expect(choiceOf(askOf(choice), metrics)).toEqual(choice);
    expect(askOf(choices[1]!).where).toEqual([{ status: 200 }, { method: "GET", route: "/" }]);
  });
  test("holds two metrics, and asks them as code writes them", () => {
    const [, route, status] = REQUESTS.fields;
    const one: Choice = { metric: PAID, how: "sum total", only: [], by: null };
    const other = { metric: REQUESTS, how: "p95 duration", only: [{ field: status!, value: "200" }] };
    const second = { from: REQUESTS.key, where: [{ status: 200 }], measure: { p95: "duration" } };
    expect((["divide", "percent", "minus"] as const).map((as) => { const { from: _, measure: __, ...two } = askOf(withSecond(one, { ...other, as })); return two; })).toEqual([{ dividedBy: second }, { dividedBy: second, percent: true }, { minus: second }] as never);
    for (const as of ["divide", "percent", "minus"] as const) expect(choiceOf(askOf(withSecond(one, { ...other, as })), metrics)).toEqual(withSecond(one, { ...other, as }));
    expect((["divide", "percent", "minus"] as const).map((as) => calledBy(withSecond(one, { ...other, as })))).toEqual(["Orders paid, total / Requests, slowest 5%", "Orders paid, total / Requests, slowest 5%", "Orders paid, total − Requests, slowest 5%"]);
    expect(unitOf(withSecond(one, { ...other, as: "percent" }))).toBe("%");
    expect(unitOf(withSecond(one, { ...other, as: "divide" }))).toBeUndefined();
    expect(unitOf(withSecond(one, { ...other, how: "count", as: "divide" }))).toBe(unitOf(one));
    expect(route).toBeDefined();
  });
  test("two metrics are split by what both have, and narrowed together", () => {
    const [, route, status] = REQUESTS.fields;
    const two = withSecond({ metric: REQUESTS, how: "count", only: [], by: status! }, { metric: PAID, how: "count", only: [], as: "divide" });
    expect([two.by, splitsOf(two).map(({ id }) => id)]).toEqual([null, ["route"]]);
    const narrow = onlyOf(two, [{ field: route!, value: "GET /" }, { field: status!, value: "200" }]);
    expect([narrow.only.length, narrow.other!.only.map(({ field }) => field.id)]).toEqual([2, ["route"]]);
    expect(onlyOf(narrow, []).other!.only).toEqual([]);
    expect(withSecond(narrow, undefined)).toEqual({ metric: REQUESTS, how: "count", by: null, only: narrow.only });
  });
  test("a name of before has no one in it to narrow it to", () => {
    expect(choiceOnAll({ from: "calls", measure: "count" }, [metric("all:calls", "Calls", [split("host")])])).toMatchObject({ only: [] });
  });
  test("leaves alone a question it has no words for", () => {
    for (const ask of [{ ...count, where: [{ duration: { atLeast: 500 } }] }, { from: "requests", measure: { share: { outcome: "failed" } } }, { ...count, by: ["host"] }, { from: "gone", measure: "count" }] as AskJson[]) expect(choiceOf(ask, metrics)).toBeNull();
  });
  test("offers the ways to measure a metric, with the name of the field when there are several", () => {
    expect(waysOf(REQUESTS).map(({ label }) => label)).toEqual(["Count", "Average", "Median", "Slowest 5%", "Slowest 1%", "Slowest", "Fastest"]);
    expect(waysOf(POOL)[0]!.label).toBe("Average");
    expect([firstWay(REQUESTS), firstWay(PAID), firstWay(POOL)]).toEqual(["count", "sum total", "avg value"]);
  });
  test("another metric keeps the split and the filters it has too", () => {
    const [, route, status] = REQUESTS.fields;
    const next = showing({ metric: REQUESTS, how: "p95 duration", by: route!, only: [{ field: status!, value: "200" }, { field: route!, value: "GET /" }] }, PAID);
    expect([next.how, next.by?.id, next.only.map(({ field }) => field.id)]).toEqual(["sum total", "route", ["route"]]);
  });
  test("names a chart after its question", () => {
    const [, route] = REQUESTS.fields;
    expect([namedAfter({ metric: REQUESTS, how: "p95 duration", by: route!, only: [] }, "lines"), namedAfter({ metric: REQUESTS, how: "count", by: route!, only: [] }, "top"), tileFor(PAID, "x").title]).toEqual(["Requests, slowest 5%", "Requests by route", "Orders paid"]);
  });
  test("offers only the drawings that say something", () => {
    const one: Tile = { id: "x", title: "x", as: "bars", ask: count };
    expect(looksFor(one)).toEqual(["lines", "bars", "area"]);
    expect(looksFor({ ...one, ask: { ...count, by: ["route"] } })).toEqual(["lines", "bars", "area", "top", "table"]);
    expect(looksFor({ ...one, ask: { from: "requests", measure: { p95: "duration" } } })).toEqual(["lines", "spread"]);
    expect(asking(one, { from: "requests", measure: { p95: "duration" } }).as).toBe("lines");
  });
  test("a chart draws for its room, and a list is a list in any", () => {
    expect([lookIn(tile("a"), 280, 132), lookIn(tile("a"), 600, 272), lookIn(tile("a", "number"), 300, 300), lookIn(tile("a", "number"), 700, 300), lookIn(tile("a", "top"), 200, 132)]).toEqual(["number", "lines", "number", "lines", "top"]);
  });
  test("leads to the same question in Explore, whatever it asks", () => {
    expect(exploreOf({ ...tile("a"), ask: { ...count, where: [{ duration: { atLeast: 500 } }], over: "30d" }, against: "day" } as Tile)).toEqual({ to: "/explore", search: { ask: { ...count, where: [{ duration: { atLeast: 500 } }] }, vs: "day" } });
  });
  test("is named whole once it stands by itself", () => {
    const [, route, status] = REQUESTS.fields;
    expect(wholeNameOf({ metric: REQUESTS, how: "p95 duration", only: [{ field: route!, value: "GET /" }], by: status! })).toBe("Requests, slowest 5% of GET / by status");
  });
});

describe("what SQL draws", () => {
  const minute = 60_000;
  test("a column for each line, zeros where nothing was counted, and failures in the red", () => {
    const drawing = ofRows([{ t: 2 * minute, ok: 4, error: 0 }, { t: 4 * minute, ok: 6, error: 1 }, { t: 5 * minute, ok: 1, error: 0 }], ["t", "ok", "error"], "bars", [0, 6 * minute]);
    expect(drawing).toMatchObject({ is: "lines", start: 0, step: minute, whole: true, lines: [{ label: "All", values: [0, 0, 4, 0, 7, 1, 0] }, { label: "Error", bad: true }] });
  });
  test("a row for each name and moment gives a line for each name", () => {
    const drawing = ofRows([{ at: "1970-01-01 00:01:00", host: "a", n: 1 }, { at: "1970-01-01 00:01:00", host: "b", n: 5 }, { at: "1970-01-01 00:02:00", host: "a", n: 2 }], ["at", "host", "n"], "lines", [minute, 2 * minute]);
    expect(drawing).toMatchObject({ is: "lines", lines: [{ label: "b", values: [5, null] }, { label: "a", values: [1, 2] }] });
  });
  test("names and numbers are a list, and the rest are rows", () => {
    expect(ofRows([{ route: "/a", n: 3 }], ["route", "n"], "top", [0, 1])).toMatchObject({ is: "list", rows: [{ label: "/a", value: 3 }] });
    expect(ofRows([{ route: "/a", n: 3 }], ["route", "n"], "table", [0, 1])).toMatchObject({ is: "rows", columns: ["route", "n"] });
    expect(ofRows([], ["n"], "number", [0, 1])).toEqual({ is: "nothing", because: "nothing matched" });
  });
});

test("failures are trouble when there are far more of them than usual", () => {
  expect(hasRisen([0, 1, 0, 2, 1, 0, 1, 0, 1, 1, 0, 1])).toBe(false);
  expect(hasRisen([0, 1, 0, 2, 1, 0, 1, 0, 1, 1, 9, 12])).toBe(true);
  expect(hasRisen(Array.from({ length: 24 }, () => 0))).toBe(false);
});
test("the limits of a spread double, around what is usual", () => {
  const limits = limitsFor(100, 400);
  expect(limits).toHaveLength(7);
  expect(limits.at(-1)!).toBeGreaterThan(400);
  expect(limits[0]!).toBeLessThan(100);
});

test("a small picture holds a level until it is measured again", () => {
  expect(held([null, 4, null, null, 7, null])).toEqual([4, 4, 4, 4, 7, 7]);
  expect(held([null, null])).toEqual([null, null]);
});
