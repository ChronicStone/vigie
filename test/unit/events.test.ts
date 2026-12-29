import { describe, expect, test } from "bun:test";
import { compareEvents, comparedAs, holds, traitText } from "../../server/answers/compare-events.ts";
import { chosen, type Event, factsOf, mainNumber, placeIn, spentIn } from "../../server/answers/event-fields.ts";
import { oddIn } from "../../server/answers/odd-fields.ts";
import { liveFilter } from "../../server/api/log-match.ts";
import { parseSearch } from "../../server/api/log-search.ts";
import { apartFrom } from "../../server/api/events.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { normalizeLogs } from "../../server/ingest/normalize.ts";
import { besideKind, kindIn } from "../../web/src/lib/query.ts";
import { amount, FROM_BROWSER, isFromBrowser, kindName, labelOf, saysOf, traitSaid } from "../../web/src/logs/words.ts";
import { otlp, renders, SLOW } from "../support/renders.ts";

const sent = renders(Date.UTC(2026, 11, 25, 11), 1000);
const stored = normalizeLogs(otlp(sent)) as { LogAttributes: Record<string, string>; Kinds: Event["kinds"]; ServiceVersion: string }[];
const events: Event[] = stored.map(({ LogAttributes, Kinds, ServiceVersion }, i) => ({ id: String(i), fields: { version: ServiceVersion, ...LogAttributes }, kinds: Kinds }));
const isSlow = ({ fields }: Event) => Number(fields.firstByte) > SLOW;
const [slow, others] = [events.filter(isSlow), events.filter((event) => !isSlow(event))];
const event = (fields: Record<string, string>, kinds: Event["kinds"] = {}, id = "x"): Event => ({ id, fields, kinds });

describe("what arrives", () => {
  const [row] = stored;
  test("is named by its app, also when only OpenTelemetry says it", () => expect(row!.LogAttributes.operation).toBe("ssr.render"));
  test("a page cannot pass for a server, nor a server be taken for a page", () => {
    const said = (origin: typeof HERE, fields: Record<string, unknown>) => normalizeLogs(otlp([{ ...sent[0]!, fields }]), origin)[0].LogAttributes["vigie.sentBy"];
    expect(said({ ...HERE, page: true }, {})).toBe("browser");
    expect(said({ ...HERE, page: true }, { "vigie.sentBy": "server" })).toBe("browser");
    expect(said(HERE, { "vigie.sentBy": "browser" })).toBeUndefined();
  });
  test("what came with the key of a page is marked, whatever it says of itself, and what a server sent is not", async () => {
    const isMarked = (origin: typeof HERE, fields: Record<string, unknown>) => isFromBrowser(normalizeLogs(otlp([{ ...sent[0]!, fields }]), origin)[0].LogAttributes);
    expect(isMarked({ ...HERE, page: true }, { "vigie.sentBy": "server" })).toBe(true);
    expect(isMarked(HERE, { "vigie.sentBy": "browser" })).toBe(false);
    expect(isMarked(HERE, {})).toBe(false);
    // The guide sends people to look for these very words.
    expect(await Bun.file("site/content/docs/02.guides/06.logs.md").text()).toContain(`**${FROM_BROWSER}**`);
  });
  test("what a page says of the app keeps its words beside the rest, and is no request, job or event of the app", () => {
    const said = (name: string, fields: Record<string, unknown>) => normalizeLogs(otlp([{ ...sent[0]!, name, fields }]), { ...HERE, page: true })[0];
    expect(said("task.started", { method: "GET", task: { id: "1", kind: "mail" }, durationMs: 5, vigie: { fingerprint: "x" }, "page.view": "a", status: 200, cart: null })).toMatchObject({ InstanceId: "", ServiceVersion: "", LogAttributes: { "page.version": sent[0]!.version, "page.method": "GET", "page.task.id": "1", "page.task.kind": "mail", "page.vigie.fingerprint": "x", "page.view": "a", status: "200" }, Kinds: { cart: "null" } });
    const { LogAttributes } = said("outbox.stands", { stands: { kinds: [] } });
    expect(Object.keys(LogAttributes).filter((name) => /^(operation|stands|task|method)/.test(name))).toEqual([]);
    expect(LogAttributes["page.operation"]).toBe("outbox.stands");
  });
});

describe("a search", () => {
  test("asks for what was not sent", () => expect(parseSearch("coupon!=* order:* a!=b").filters).toEqual([{ field: "coupon", op: "missing", values: [] }, { field: "order", op: "exists", values: [] }, { field: "a", op: "not", values: ["b"] }]));
  test("and finds it on lines as they arrive", () => {
    const found = (q: string) => { const wanted = liveFilter({ q, level: "", services: "", pattern: "" }); return stored.filter((row) => wanted(row as never, row.LogAttributes)).length; };
    expect(found("nowhere!=*")).toBe(stored.length);
    expect(found("page!=*")).toBe(0);
    expect(found("kind:ssr.render engine:new")).toBe(events.filter(({ fields }) => fields.engine === "new").length);
  });
  test("the kind it keeps, when it keeps one", () => {
    expect(["kind:request status:500", "kind=ssr.render", "kind:log", "status:500", "kind:request kind:task", 'a:"kind:request"'].map(kindIn)).toEqual(["request", "ssr.render", undefined, undefined, undefined, undefined]);
    expect(besideKind("a kind:request status:500")).toBe("a status:500");
  });
});

describe("what a table of them shows", () => {
  const facts = factsOf(events);
  test("the number a visitor waits for, before the whole length", () => expect(mainNumber(facts, events.length)).toBe("firstByte"));
  test("what it is about, short fields, its steps, and no id", () => {
    const { title, columns, rail, spent } = chosen(events);
    expect({ title, columns, spent }).toEqual({ title: "page", columns: ["engine", "cache"], spent: "stages" });
    expect(rail).toEqual(["page", "engine", "cache", "version", "cdn.pop"]);
  });
  test("with a limit, the fields that set those over it apart come first, and the columns stay", () => {
    const { columns, rail } = chosen(events, factsOf(events), "firstByte", isSlow);
    expect(columns).toEqual(["engine", "cache"]);
    expect(rail.slice(0, 3).toSorted()).toEqual(["cdn.pop", "engine", "stock.tries"]);
  });
  test("one event, or none, is enough not to break", () => {
    expect(chosen([])).toMatchObject({ title: null, columns: [], rail: [], main: null, spent: null });
    expect(chosen([event({ a: "1" })])).toMatchObject({ title: null, columns: [] });
  });
  test("a route is what a request is about", () => expect(placeIn(["status", "route.pattern", "user.id"])).toBe("route.pattern"));
  test("steps in the order they were sent, and the one that never came", () => {
    expect(spentIn(event({ "stages.stock": "66", "stages.payment": "504" }, { "stages.order": "null" }))).toEqual({ field: "stages", parts: [{ name: "stock", took: 66 }, { name: "payment", took: 504 }, { name: "order", took: null }] });
    expect(spentIn(event({ "steps.a": "done", "steps.b": "4" }))).toBeNull();
  });
});

describe("what is unusual in one", () => {
  const one = slow[0]!;
  const peers = (of: Event) => events.filter(({ id }) => id !== of.id);
  test("the far stock, not the ids nor what the steps say", () => {
    const { main, odd } = oddIn(one, { kind: peers(one), place: peers(one).filter(({ fields }) => fields.page === one.fields.page) }, "firstByte");
    expect(main!.value).toBe(Number(one.fields.firstByte));
    expect(main!.usual).toBeLessThan(200);
    expect(odd.flatMap(({ field, with: also }) => [field, ...also])).toContain("stock.region");
    expect(odd.map(({ field }) => field)).not.toContain("request.id");
  });
  test("nothing in a usual one, and nothing without enough others", () => {
    const usual = others.find(({ fields }) => fields["cdn.pop"] === "CDG" && fields.engine === "old")!;
    expect(oddIn(usual, { kind: peers(usual), place: [] }, "firstByte").odd).toEqual([]);
    expect(oddIn(one, { kind: events.slice(0, 10), place: [] }, "firstByte")).toEqual({ main: null, odd: [] });
  });
});

describe("what some share", () => {
  const found = compareEvents(slow, others, new Set(["firstByte"]), "firstByte");
  test("the reason first, with what always goes with it", () => {
    expect(found.rows[0]).toMatchObject({ field: "stock.region", value: "eu-central", inside: 1, others: 0, usual: "eu-west" });
    expect(found.rows[0]!.with.map(({ field }) => field)).toContain("stock.tries");
  });
  test("never the question again: that the slow ones took long is no answer", () => {
    const said = found.rows.map(({ field }) => field);
    for (const field of ["firstByte", "took", "stages.data", "stock.took"]) expect(said).not.toContain(field);
    expect(found.repeat).toContain("took");
    expect(found.ids).toContain("request.id");
  });
  test("too few say nothing", () => {
    const few = compareEvents(slow.slice(0, 5), others, new Set(["firstByte"]));
    expect(few).toMatchObject({ few: true, rows: [] });
    expect(comparedAs(few, 5, others.length).says).toBe("Too few to compare");
  });
  test("chance is no reason: any half against the other half", () => {
    const half = compareEvents(events.filter((_, i) => i % 2 === 0), events.filter((_, i) => i % 2 === 1), new Set());
    expect(half.rows).toEqual([]);
    expect(comparedAs(half, 500, 500).says).toStartWith("Nothing sets them apart");
  });
  test("one number for each event does not stand for a reason, and a null is a value", () => {
    const side = (coupon: string | null, from: number) => Array.from({ length: 60 }, (_, i) => event(coupon === null ? { n: String(from + i) } : { n: String(from + i), coupon }, coupon === null ? { coupon: "null" } : {}, `${from + i}`));
    expect(compareEvents(side(null, 0), side("NOEL", 0), new Set()).split[0]).toMatchObject({ field: "coupon", value: "null", inside: 1, others: 0 });
  });
  test("as a search asks for it", () => {
    const trait = { field: "carrier", value: "La Poste", op: "is" } as const;
    expect(traitText(trait)).toBe('carrier="La Poste"');
    expect(parseSearch(traitText(trait)).filters).toEqual([{ field: "carrier", op: "is", values: ["La Poste"] }]);
    expect(traitText({ field: "coupon", value: "*", op: "missing" })).toBe("coupon!=*");
    expect(holds(event({ n: "42" }), { field: "n", value: "40", op: "gte" })).toBe(true);
  });
});

test("one group stands apart when it is twice as slow as every other", () => {
  const group = (name: string, half: number, over: number, events = 100) => ({ values: [name], events, over, half, most: half * 2 });
  expect(apartFrom([group("MRS", 1040, 100), group("CDG", 140, 1), group("FRA", 72, 0)], true)?.values).toEqual(["MRS"]);
  expect(apartFrom([group("MRS", 200, 60), group("CDG", 140, 1)], true)).toBeNull();
  expect(apartFrom([group("MRS", 1040, 10), group("CDG", 140, 50)], true)).toBeNull();
  expect(apartFrom([group("MRS", 1040, 4, 4), group("CDG", 140, 1)], true)).toBeNull();
});

describe("in words", () => {
  test("a field by what it means", () => expect(["firstByte", "cdn.pop", "version", "stock.region", "durée_de_traitement"].map(labelOf)).toEqual(["First byte", "Edge", "Release", "Stock region", "Durée de traitement"]));
  test("a kind by its last part, whole when two end alike", () => expect([kindName("ssr.render"), kindName("ssr.hydrated"), kindName("import.entry"), kindName("a.export", ["a.export", "b.export"]), kindName("orders.create"), kindName("task.receipts.email"), kindName("request"), kindName("task"), kindName("page.viewed")]).toEqual(["Renders", "Hydrated", "Entries", "a.export", "orders.create", "receipts.email", "Requests", "Runs", "Page views"]));
  test("a value beside its field", () => expect([saysOf("engine", "new"), saysOf("cache", "miss"), saysOf("version", "2.4.0"), saysOf("streamed", "false"), saysOf("level", "error")]).toEqual(["New engine", "Cache miss", "Release 2.4.0", "No streamed", "Failed"]));
  test("a number in what it counts", () => expect([amount("firstByte", 1053), amount("stages.route", 0.4), amount("took", 95_000), amount("html", 107_911), amount("total", 1234.5)]).toEqual(["1.05 s", "0.4 ms", "1 min 35 s", "105 KB", "1,235"]));
  test("a limit, and what was not sent", () => expect([traitSaid({ field: "queries", op: "gte", value: "40" }), traitSaid({ field: "coupon", op: "missing", value: "*" })]).toEqual(["40 or more", "none"]));
});
