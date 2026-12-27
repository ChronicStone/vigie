import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { localAccess } from "../../server/access/can.ts";
import { type Actor } from "../../server/api/http.ts";
import { eventCompare, eventFigures, eventGroups, eventKinds, eventRows, eventSides, eventStory, eventStrip, eventTable, keepEventColumns } from "../../server/api/events.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { normalizeLogs } from "../../server/ingest/normalize.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { compareTool } from "../../server/mcp/tools/compare.ts";
import { type Call } from "../../server/mcp/tool.ts";
import { migrate } from "../../server/schema.ts";
import { otlp, renders, SLOW } from "../support/renders.ts";

/** Every answer of the pages about events, and the agent's, against figures counted by hand on what was sent. */
const CH = process.env.CLICKHOUSE_URL;
const NOW = Math.floor(Date.now() / 1000) * 1000;
const window = { env: "DEV", from: NOW - 3_600_000, to: NOW };
const sent = renders(NOW, 3000);
const isSlow = ({ fields }: (typeof sent)[number]) => Number(fields.firstByte) > SLOW;
const slow = sent.filter(isSlow);
const q = "kind:ssr.render firstByte>300";
const checkout = { t: NOW - 60_000, name: "shop.checkout", version: "2.4.0", says: "No candle left", bad: true, fields: { took: 594, "error.message": "No candle left", "error.why": "Someone else paid for the last one.", "error.fix": "Reserve it.", stages: { stock: 66, payment: 504, order: null }, visitor: { id: "v_1" }, zip: "01234", big: "12345678901234567890", cart: { lines: [{ sku: "A", price: 12 }] } } };
const seen = { t: NOW - 50_000, name: "ssr.hydrated", version: "2.4.0", says: "/", fields: { page: "/", took: 86 } };
const ids: Record<string, string> = {};

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  const put = async (rows: { EventId: string; Body: string }[]) => { for (let i = 0; i < rows.length; i += 500) await insert("logs", rows.slice(i, i + 500).map((row) => JSON.stringify(row)).join("\n")); };
  const rows = normalizeLogs(otlp(sent));
  ids.slow = rows[sent.findLastIndex(isSlow)].EventId;
  const [failed] = normalizeLogs(otlp([checkout]));
  const [page] = normalizeLogs(otlp([seen]), { ...HERE, page: true });
  Object.assign(ids, { failed: failed.EventId, page: page.EventId });
  await put([...rows, failed, page]);
}, 60_000);
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("events of one kind", () => {
  test("the kinds there are", async () => expect(await eventKinds(window)).toEqual([{ kind: "ssr.render", lines: 3000 }, { kind: "shop.checkout", lines: 1 }, { kind: "ssr.hydrated", lines: 1 }]));

  test("a table picks its columns, and says the limit that was asked", async () => {
    const table = await eventTable({ ...window, q });
    expect(table).toMatchObject({ title: "page", main: "firstByte", by: "vigie", limit: { field: "firstByte", over: 300 }, columns: ["engine", "cache"], spent: ["stages.route", "stages.data", "stages.shell", "stages.stream"] });
    expect(table.fields.find(({ field }) => field === "coupon")).toEqual({ field: "coupon", example: "", is: "null" });
    // It reads some of them: the same ones, so that no column comes and goes.
    expect((await eventTable({ ...window, q })).columns).toEqual(table.columns);
  });

  test("figures are counted on all of them, and a list does not narrow itself", async () => {
    const figures = await eventFigures({ ...window, q: `${q} engine:new`, main: "firstByte", rail: ["engine", "cdn.pop"] });
    expect([figures.events, figures.of]).toEqual([slow.length, 3000]);
    expect(figures.asked!.half).toBeGreaterThan(900);
    expect(figures.all!.half).toBeLessThan(200);
    expect(figures.before).toBeNull();
    expect(figures.rail).toEqual([{ field: "engine", values: [{ value: "new", lines: slow.length }] }, { field: "cdn.pop", values: [{ value: "MRS", lines: slow.length }] }]);
    const both = await eventFigures({ ...window, q: "kind:ssr.render engine:new", main: null, rail: ["engine"] });
    expect(both.rail[0]!.values.map(({ value }) => value).toSorted()).toEqual(["new", "old"]);
  });

  test("rows hold what is shown, page after page", async () => {
    const read = (before?: number) => eventRows({ ...window, q, title: "page", main: "firstByte", columns: ["cdn.pop", "nowhere"], spent: ["stages.route", "stages.data"], limit: 50, before });
    const first = await read();
    const last = slow.at(-1)!;
    const { route, data } = last.fields.stages as Record<string, number>;
    expect(first.rows[0]).toMatchObject({ t: last.t, title: last.fields.page, main: last.fields.firstByte, cells: ["MRS", ""], spent: [route, data] });
    let [all, next] = [first.rows, first.next];
    while (next) { const more = await read(next); all = [...all, ...more.rows]; next = more.next; }
    expect(new Set(all.map(({ id }) => id)).size).toBe(slow.length);
  });

  test("over time, with the release that came", async () => {
    const strip = await eventStrip({ ...window, q });
    const sum = (list: number[]) => list.reduce((all, one) => all + one, 0);
    expect([sum(strip.asked), sum(strip.others)]).toEqual([slow.length, 3000 - slow.length]);
    expect(strip.releases.at(-1)).toEqual({ version: "2.4.0", t: sent.find(({ version }) => version === "2.4.0")!.t });
  });

  test("a release of another service is not theirs", async () => {
    await insert("logs", normalizeLogs(otlp([{ ...seen, name: "other.thing", version: "9.9.9" }], "elsewhere")).map((row: object) => JSON.stringify(row)).join("\n"));
    expect((await eventStrip({ ...window, q })).releases.map(({ version }) => version)).not.toContain("9.9.9");
  });

  test("in groups, a limit is counted in each", async () => {
    const { rows, groups, limit, apart } = await eventGroups({ ...window, q, by: ["cdn.pop", "engine"] });
    expect([rows.length, groups, limit]).toEqual([8, 8, "firstByte>300"]);
    expect(rows[0]).toMatchObject({ values: ["MRS", "new"], events: slow.length, over: slow.length });
    expect(apart?.values).toEqual(["MRS", "new"]);
    await expect(eventGroups({ ...window, q, by: [] })).rejects.toThrow("Group by one field");
  });

  test("columns for everyone, and back", async () => {
    const owner: Actor = { id: "ada", name: "Ada", through: "app", access: localAccess() };
    keepEventColumns({ kind: "ssr.render", columns: ["cdn.pop"] }, owner);
    expect(await eventTable({ ...window, q })).toMatchObject({ columns: ["cdn.pop"], by: "everyone" });
    keepEventColumns({ kind: "ssr.render", columns: [] }, owner);
    expect((await eventTable({ ...window, q })).by).toBe("vigie");
  });
});

describe.skipIf(!CH)("compared", () => {
  test("worth comparing before anyone asks: the slow ones, the new engine, the release last", async () => {
    const sides = await eventSides({ ...window, q });
    expect(sides.map(({ q }) => q)).toEqual(["firstByte>300", "engine:new", "version:2.4.0"]);
    expect(sides[0]!.events).toBe(slow.length);
  });
  test("the slow ones share the far stock: each share is counted on all of them", async () => {
    const found = await eventCompare({ ...window, q });
    expect([found.inside, found.others]).toEqual([slow.length, 3000 - slow.length]);
    expect(found.rows[0]).toMatchObject({ field: "stock.region", value: "eu-central", inside: 1, others: 0, has: slow.length, search: "stock.region=eu-central" });
    const engine = found.rows.find(({ field }) => field === "engine");
    if (engine) expect(engine.others).toBeCloseTo(sent.filter((one) => !isSlow(one) && one.fields.engine === "new").length / (3000 - slow.length), 5);
    expect(found.drawn).toMatchObject({ field: "firstByte", limit: 300 });
    // The first line of the table is the first bit of a dot.
    expect(found.drawn!.dots.filter(([, , asked, rows]) => asked && rows % 2 === 1).length).toBe(slow.length);
  });
  test("with another group, and with too few", async () => {
    const found = await eventCompare({ ...window, q: "kind:ssr.render engine:new", against: { q: "kind:ssr.render engine:old version:2.4.0" } });
    expect(found.others).toBe(sent.filter(({ version, fields }) => version === "2.4.0" && fields.engine === "old").length);
    expect(found.rows.concat(found.split).map(({ field }) => field)).not.toContain("version");
    expect((await eventCompare({ ...window, q: "kind:ssr.render engine:nope" })).few).toBe(true);
    await expect(eventCompare({ ...window, q: "kind:ssr.render" })).rejects.toThrow("Say which of these events");
  });
  const call = { environment: "DEV", from: window.from, to: NOW, now: NOW, limit: 12 } as Call;
  test("an agent gets the same", async () => {
    const { data, understood } = await compareTool.run({ a: "events:kind=ssr.render firstByte>300" } as never, call);
    expect(understood).toContain("against the others of the same kind");
    expect(data).toMatchObject({ events: { a: slow.length, b: 3000 - slow.length }, sure: "certain" });
    expect((data as { differences: unknown[] }).differences[0]).toEqual({ has: "stock.region=eu-central", a: "100%", b: "0%", events: slow.length, usual: "eu-west", alwaysWith: ["stock.tries=3"] });
    await expect(compareTool.run({ a: "events:kind=ssr.render" } as never, call)).rejects.toThrow("no rest to compare");
    await expect(compareTool.run({ a: "events:firstBite>300" } as never, call)).rejects.toThrow("firstBite");
    expect(await compareTool.run({ a: "events:kind=ssr.render engine=nope" } as never, call)).toMatchObject({ data: [], nothing: { because: "none" } });
  });
});

describe.skipIf(!CH)("one event", () => {
  test("a slow one: against its page, its steps with what ran inside, and what is unusual", async () => {
    const story = await eventStory(ids.slow!);
    expect(story).toMatchObject({ kind: "ssr.render", about: "page", browser: false, error: null, main: { field: "firstByte" } });
    expect(story.main!.usual!).toBeLessThan(200);
    expect(story.spent!.parts.map(({ name }) => name)).toEqual(["route", "data", "shell", "stream"]);
    expect(story.spent!.parts[1]!.inside[0]).toMatchObject({ name: "stock.forProduct", tries: 3 });
    expect(story.odd.map(({ field }) => field)).toContain("stock.region");
    expect(story.odd.map(({ field }) => field)).not.toContain("stages.data");
    expect(story.related.find(({ is }) => is === "same")).toMatchObject({ field: "visitor.id" });
  });
  test("one that failed says why, and gives back what was sent", async () => {
    const story = await eventStory(ids.failed!);
    expect(story).toMatchObject({ title: "No candle left", error: { why: "Someone else paid for the last one.", fix: "Reserve it." }, odd: [] });
    expect(story.spent!.parts.at(-1)).toEqual({ name: "order", took: null, usual: null, inside: [] });
    expect(JSON.parse(story.json)).toMatchObject({ took: 594, zip: "01234", big: "12345678901234567890", stages: { order: null }, cart: { lines: [{ sku: "A", price: 12 }] }, visitor: { id: "v_1" } });
  });
  test("one that a page sent says so", async () => expect((await eventStory(ids.page!)).browser).toBe(true));
});

/** Names that nobody chose for us, in a population of its own: the last hour of STG. */
describe.skipIf(!CH)("fields that an app names as it likes", () => {
  const staging = { ...window, env: "STG" };
  const put = async (kind: string, all: Record<string, string>[]) => insert("logs", all.map((fields, i) => JSON.stringify({ Timestamp: new Date(NOW - 60_000 - i * 1000).toISOString(), EventId: crypto.randomUUID().replaceAll("-", ""), Environment: "STG", ServiceName: "shop", Body: "sent", LogAttributes: { operation: kind, durationMs: String(10 + i), ...fields } })).join("\n"));
  test.each(["constructor", "toString", "valueOf", "hasOwnProperty", "__proto__"])("one of them is called %s, in one event and in all", async (name) => {
    const own = (value: string) => JSON.parse(`{"${name}":"${value}"}`) as Record<string, string>;
    await put(`one.${name}`, Array.from({ length: 60 }, (_, i) => ({ engine: i % 2 ? "a" : "b", ...(i ? {} : own("x")) })));
    await put(`all.${name}`, Array.from({ length: 60 }, (_, i) => own(i % 2 ? "a" : "b")));
    for (const kind of [`one.${name}`, `all.${name}`]) {
      const ask = { ...staging, q: `kind:${kind}` };
      const table = await eventTable(ask);
      expect(table.main).toBe("durationMs");
      const { rows } = await eventRows({ ...ask, title: table.title, columns: [name], main: table.main, limit: 100 });
      expect(rows.filter(({ cells }) => cells[0]).length).toBe(kind.startsWith("one") ? 1 : 60);
      await eventFigures({ ...ask, rail: table.rail, main: table.main });
      expect((await eventCompare({ ...staging, q: `kind:${kind} durationMs>30` })).few).toBe(false);
      expect((await eventStory(rows[0]!.id)).kind).toBe(kind);
    }
  });
  test("a hundred thousand names, a few in each event: two sides are compared, and others are answered meanwhile", async () => {
    await put("wild", Array.from({ length: 1_000 }, (_, i) => ({ engine: i % 2 ? "a" : "b", side: i > 500 ? "late" : "early", ...Object.fromEntries(Array.from({ length: 100 }, (_, f) => [`prices.sku_${i}_${f}`, String(f)])) })));
    let [last, longest] = [performance.now(), 0];
    const beat = setInterval(() => { const now = performance.now(); longest = Math.max(longest, now - last); last = now; }, 10);
    const { rows, split } = await eventCompare({ ...staging, q: "kind:wild durationMs>511" });
    await Bun.sleep(20);
    clearInterval(beat);
    expect([...split, ...rows].map(({ field, value }) => [field, value])).toContainEqual(["side", "late"]);
    expect(longest).toBeLessThan(1_000);
  }, 60_000);
});
