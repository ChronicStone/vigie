import { describe, expect, test } from "bun:test";
import { calls, field, flow, logs, metric, requests, signal, sql as writtenBy, tasks, type Question } from "../../server/builder/index.ts";
import { collect, describe as asJson } from "../../server/builder/collect.ts";
import { type QueryJson } from "../../sdk/json/index.ts";
import { answer, ReadError, review, type Bounds, type Reader } from "../../server/query/index.ts";
import { partsOf } from "../../server/answers/measures.ts";
import { named } from "../../server/query/vocabulary.ts";
import * as shop from "../support/shop.ts";

const NOW = Date.UTC(2026, 5, 1, 12);
const sent: Parameters<Reader>[0][] = [];
/** A store that has nothing, and remembers what it was asked. Asked what a text says, it always has an answer. */
const empty: Reader = async (statement) => (sent.push(statement), { rows: statement.sql.startsWith("EXPLAIN") ? [{ explain: "QUERY" }] : [], ms: 1, rowsRead: 0 });
const bounds = (more: Partial<Bounds> = {}): Bounds => ({ vocabulary: { signals: {}, flows: {} }, environment: "PRD", time: { from: NOW - 86_400_000, to: NOW, now: NOW }, reads: "everything", sees: { people: "shown", sql: true }, read: empty, ...more });
const ask = (question: Question, more: Partial<Bounds> = {}) => {
  const { query, ...vocabulary } = asJson(question);
  sent.length = 0;
  return answer(query, bounds({ vocabulary, ...more }));
};
const raw = (query: QueryJson, { signals = {}, flows = {} }: Partial<Bounds["vocabulary"]> = {}) => answer(query, bounds({ vocabulary: { signals, flows } }));
const problemOf = async (asked: ReturnType<typeof answer>) => {
  const answered = await asked;
  return answered.state === "failed" ? answered.problem : answered;
};

const { signals, flows } = collect(Object.values(shop)).manifest;
const refund = signal("refund", { fields: { order: field.id("order.id"), amount: field.money("amount", "EUR"), card: field.secret("card") } });

describe("a question that means nothing is refused, with the name that was probably meant", () => {
  const cases: [string, QueryJson, { at: string; says: string; fix?: string }][] = [
    ["a source nobody defined", { from: "order.payed", measure: "count" }, { at: "from", says: 'There is no "order.payed" here.', fix: 'Did you mean "order.paid"?' }],
    ["a field that does not exist", { from: "order.paid", measure: { sum: "totl" } }, { at: "measure.sum", says: 'There is no field "totl" here.', fix: 'Did you mean "total"?' }],
    ["a field in a filter", { from: "order.paid", where: [{ carier: "parcelo" }], measure: "count" }, { at: "where[0].carier", says: 'There is no field "carier" here.', fix: 'Did you mean "carrier"?' }],
    ["a name every object has", { from: "constructor", measure: "count" }, { at: "from", says: 'There is no "constructor" here.' }],
    ["a value a choice cannot have, which would have read as 0", { from: "order.paid", where: [{ carrier: "parcello" }], measure: "count" }, { at: "where[0].carrier", says: '"parcello" is not one of its values.', fix: 'Did you mean "parcelo"?' }],
    ["the state of a flow, misspelt", { from: "shipping", where: [{ state: "stucked" }], measure: "count" }, { at: "where[0].state", says: '"stucked" is not one of its values.', fix: 'Did you mean "stuck"?' }],
    ["a sum of words", { from: "order.paid", measure: { sum: "carrier" } }, { at: "measure.sum", says: '"carrier" is a choice, which has no sum.' }],
    ["one group per amount", { from: "order.paid", measure: "count", by: ["total"] }, { at: "by[0]", says: '"total" is a money: nearly every event has its own, so there would be as many groups as events.' }],
    ["a duration where there is a number", { from: "requests", where: [{ status: { above: "2h" } }], measure: "count" }, { at: "where[0].status", says: '"2h" is a duration, and this is a number.' }],
    ["a duration that would have to be equal", { from: "requests", where: [{ duration: 12 }], measure: "count" }, { at: "where[0].duration", says: "A duration is compared, never equal." }],
    ["a percentage of nothing", { from: "requests", measure: { share: {} } }, { at: "measure.share", says: "A percentage of what? This filter is empty." }],
    ["a point per second for a day", { from: "requests", measure: "count", over: "1s" }, { at: "over", says: "One point every 1s makes more than 1000 points.", fix: 'Use a longer step, or "auto".' }],
    ["a flow inside a request", { from: "shipping", measure: "count", per: "request" }, { at: "per", says: "What a flow follows is not inside a request." }],
  ];
  test.each(cases)("%s", async (_, query, problem) => expect(await problemOf(raw(query, { signals, flows }))).toMatchObject(problem));

  test("a secret was never stored", async () => {
    const { signals } = asJson(refund.count());
    expect(await problemOf(raw({ from: "refund", rows: ["card"] }, { signals }))).toEqual({ at: "rows[0]", says: '"card" is secret: it was dropped when it arrived.' });
  });

  test("two readings of a level are not added", async () => {
    const memory = asJson(metric("memory.used", { used: field.reading("metric.value") }).avg("used"));
    expect(await problemOf(raw({ from: "metric:memory.used", measure: { sum: "used" } }, memory))).toMatchObject({ at: "measure.sum", says: '"used" is a level read now and then. Adding two readings means nothing.' });
  });

  test("a signal defined from itself does not turn forever", async () => {
    const loop = { a: { from: "b", fields: {} }, b: { from: "a", fields: {} } };
    expect(await problemOf(raw({ from: "a", measure: "count" }, { signals: loop }))).toMatchObject({ says: '"a" is defined from itself: a, from b, from a.' });
  });

  test("nothing is read for any of them", async () => {
    sent.length = 0;
    await raw({ from: "nothing", measure: "count" });
    expect(sent).toEqual([]);
  });
});

describe("a flow that cannot be followed", () => {
  const start = signal("start", { fields: { order: field.id("order.id") } });

  test("a step that shares no id with the ones before is refused, and the message says what to add", async () => {
    const lost = signal("lost", { fields: { crate: field.id("crate.id") } });
    expect(await problemOf(ask(flow("f", { by: "order", start, steps: { lost: { on: lost } } }).stuck.count()))).toMatchObject({ at: "flows/f.steps[0]", says: '"lost" does not carry "order", and shares no id with an earlier step that does.' });
  });

  test("everything carries the user: that does not make two events the same thing", async () => {
    const paid = signal("paid", { from: requests, fields: { order: field.id("order.id") } });
    const seen = signal("seen", { from: tasks, fields: {} });
    expect(await problemOf(ask(flow("f", { by: "order", start: paid, steps: { seen: { on: seen } } }).stuck.count()))).toMatchObject({ at: "flows/f.steps[0]" });
  });

  test("the same attribute is the same id, whatever each signal calls it", async () => {
    const sentOut = signal("sent", { fields: { reference: field.id("order.id") } });
    expect((await ask(flow("f", { by: "order", start, steps: { sent: { on: sentOut } } }).stuck.count())).state).toBe("no data");
  });
});

describe("every read is limited", () => {
  const { paid, shipping, collected, shipped, late } = shop;
  const questions: Record<string, Question> = {
    count: paid.count(),
    groups: paid.sum("total").by("carrier"),
    series: paid.count().by("carrier").over("1h"),
    "in each request": requests.max("queries").per("request"),
    rows: paid.rows("order"),
    "a flow, across two ids": shipping.count().by("state"),
    "a flow over time": shipping.stuck.count().over("1h"),
    calls: calls.count(),
    "a metric, in two tables": metric("memory.used").avg("value"),
    "SQL, with signals": writtenBy`SELECT count() FROM ${shipped} JOIN ${collected} USING (parcel) JOIN ${shipping} AS s USING (\`order\`)`,
    "SQL in a condition": logs.where((f) => writtenBy`${f.event} IN (SELECT event FROM ${paid})`).count(),
    "a monitor": late.watch,
  };
  const reads = /FROM `(?:logs|spans|metrics_gauge|metrics_sum)` PREWHERE /g;

  test.each(Object.entries(questions))("%s: by environment, by time and by what the reader may see", async (_, question) => {
    await ask(question, { reads: { project: { id: "1", dataKey: "shop" }, environments: null } });
    const texts = sent.map(({ sql: text }) => text).filter((text) => !text.startsWith("EXPLAIN"));
    expect(texts.length).toBeGreaterThan(0);
    for (const { sql: text, params, settings } of sent) {
      expect(settings.additional_table_filters).toContain(String.raw`'logs': 'Project = \'shop\''`);
      const tables = text.match(reads)?.length ?? 0;
      expect(tables).toBeGreaterThan(0);
      const limits = /FROM `\w+` PREWHERE Environment = \{(p\d+):String\} AND \w+ >= fromUnixTimestamp64Milli\(\{p\d+:Int64\}\) AND \w+ < fromUnixTimestamp64Milli\(\{p\d+:Int64\}\)/g;
      const found = [...text.matchAll(limits)];
      expect(found).toHaveLength(tables);
      for (const [, environment] of found) expect(params[environment!]).toBe("PRD");
    }
  });

  test("what may not be read is refused before anything is read: nothing would look like a zero", async () => {
    for (const reads of ["nothing", { project: { id: "1", dataKey: "shop" }, environments: new Set(["TEST"]) }] as const)
      for (const question of [paid.count(), writtenBy`SELECT count() FROM logs`]) {
        expect(await problemOf(ask(question, { reads }))).toMatchObject({ says: "You may not read this environment." });
        expect(sent).toEqual([]);
      }
  });

  test("a value is never part of the text", async () => {
    const nasty = "x' OR 1=1 -- `";
    await ask(logs.where({ event: nasty, message: { contains: nasty } }).count());
    expect(sent.map(({ sql: text }) => text).join()).not.toContain("OR 1=1");
    expect(Object.values(sent[0]!.params)).toContain(nasty);
    const odd = signal("odd", { fields: { total: field.number("a'] OR 1=1 --") } });
    await ask(odd.sum("total").by("event"));
    expect(sent[0]!.sql).not.toContain("OR 1=1");
  });
});

describe("who people are", () => {
  const hidden = { people: () => "person 1", sql: false } as const;
  const { paid, refusals } = shop;

  test("a hidden field cannot be compared, or it could be guessed", async () => {
    expect(await problemOf(ask(paid.where({ email: "a@shop.example" }).count(), { sees: hidden }))).toMatchObject({ at: "where[0].email", says: '"email" says who someone is, and you see aliases here.' });
    expect(await problemOf(ask(requests.share({ user: { startsWith: "u" } }), { sees: hidden }))).toMatchObject({ at: "measure.share.user" });
  });
  test("nor measured: the highest of one is that one", async () => {
    const hired = signal("hired", { fields: { person: field.id("person.id").personal(), salary: field.money("salary", "EUR").personal() } });
    const vocabulary = collect([hired]).manifest;
    expect(await problemOf(ask(hired.max("salary"), { sees: hidden, vocabulary }))).toMatchObject({ at: "measure.max", says: '"salary" says who someone is, and you see aliases here.' });
    expect(await problemOf(ask(hired.sum("salary").by("person"), { sees: hidden, vocabulary }))).toMatchObject({ at: "measure.sum" });
    expect((await ask(hired.uniq("person"), { sees: hidden, vocabulary })).state).not.toBe("failed");
  });
  describe("a field marked personal stays so in what is made from it", () => {
    const bought = signal("bought", { fields: { order: field.id("order.id"), buyer: field.text("buyer.name").personal() } });
    const again = signal("again", { from: bought, fields: { who: field.text("buyer.name"), shop: field.text("shop.name") } });
    const twice = signal("twice", { from: again, fields: { client: field.id("buyer.name") } });
    // The name is taken by something else, and what it stood for comes back under a third one.
    const covered = signal("covered", { from: signal("covering", { from: bought, fields: { buyer: field.text("shop.name") } }), fields: { person: field.text("buyer.name") } });
    const late = signal("late", { from: signal("plain", { fields: { who: field.text("buyer.name") } }), fields: { buyer: field.text("buyer.name").personal() } });
    const manifest = collect([bought, again, twice, covered, late, flow("sending", { by: "client", start: twice, steps: { sent: { on: twice, within: "1h" } } })]).manifest;
    const personalIn = (from: string) => Object.entries(named(manifest, from, "").fields).flatMap(([name, spec]) => ("personal" in spec && spec.personal ? [name] : [])).sort();
    const seen = { sees: hidden, vocabulary: manifest };

    test("under another name, however far down, in a flow, and when the name was taken in between", () => {
      expect(personalIn("again")).toEqual(["buyer", "user", "who"]);
      expect(personalIn("twice")).toEqual(["buyer", "client", "user", "who"]);
      expect(personalIn("sending")).toEqual(["buyer", "client", "user", "who"]);
      expect(personalIn("covered")).toEqual(["person", "user"]);
      expect(personalIn("late")).toEqual(["buyer", "user", "who"]);
    });
    test("a signal is not marked by what others make from it, and a field about nobody stays plain", () => {
      expect(personalIn("plain")).toEqual(["user"]);
      expect(personalIn("again")).not.toContain("shop");
    });
    test("its values are aliases, it cannot be compared, and Explore does not offer to split by it", async () => {
      const ada: Reader = async () => ({ rows: [{ _0: "Ada Moreau", _at: NOW, _in: "" }], ms: 1, rowsRead: 1 });
      expect(await answer({ from: "again", rows: ["who"] }, bounds({ ...seen, read: ada }))).toMatchObject({ data: { rows: [{ who: "person 1" }] } });
      expect(await answer({ from: "again", rows: ["who"] }, bounds({ vocabulary: manifest, read: ada }))).toMatchObject({ data: { rows: [{ who: "Ada Moreau" }] } });
      expect(await problemOf(answer({ from: "twice", where: [{ client: "Ada Moreau" }], measure: "count" }, bounds(seen)))).toMatchObject({ at: "where[0].client", says: '"client" says who someone is, and you see aliases here.' });
      expect(partsOf(manifest, "again").find(({ id }) => id === "who")).toMatchObject({ personal: true });
    });
  });
  test("SQL reads any column, so it is refused whole", async () => {
    expect(await problemOf(ask(refusals, { sees: hidden }))).toMatchObject({ at: "$sql" });
    expect(await problemOf(ask(paid.where((f) => writtenBy`${f.email} = 'a'`).count(), { sees: hidden }))).toMatchObject({ at: "where[0]" });
  });
  test("a signal may be made of either: whoever defined it could see", async () => {
    const vip = signal("vip", { from: requests.where((f) => writtenBy`${f.user} LIKE 'vip%'`), fields: {} });
    expect((await ask(vip.count(), { sees: hidden })).state).toBe("no data");
  });
});

describe("a store in trouble", () => {
  const failing = (message: string) => ({ read: (() => Promise.reject(new ReadError(message))) as Reader });
  test.each([
    ["Code: 241. DB::Exception: Query memory limit exceeded", "This needs more memory than one question may use."],
    ["Code: 159. DB::Exception: Timeout exceeded: elapsed 15 seconds", "This took too long, and was stopped."],
    ["Code: 158. DB::Exception: Limit for rows (controlled by 'max_rows_to_read' setting) exceeded", "This would read too many events."],
    ["Vigie's database does not answer.", "Vigie's database does not answer."],
  ])("%s", async (message, says) => {
    const answered = await ask(shop.paid.count(), failing(message));
    expect(answered).toMatchObject({ state: "failed", problem: { says } });
    expect(answered).not.toHaveProperty("data");
  });
  test("a mistake of ours is not dressed up as an answer", async () => {
    await expect(ask(shop.paid.count(), { read: () => Promise.reject(new TypeError("a bug")) })).rejects.toThrow("a bug");
  });
});

describe("a manifest is reviewed before it is accepted", () => {
  test("the shop is sound", () => expect(review(collect(Object.values(shop)).manifest)).toEqual([]));

  test("each thing that means nothing is named once, where it is written", () => {
    const { manifest } = collect(Object.values(shop));
    const broken = structuredClone(manifest) as any;
    broken.signals["order.paid"].where[0].statu = 200;
    broken.flows.shipping.steps[1].within.is.nordpost = "96h";
    broken.monitors["money-held"].watch.measure = { sum: "totals" };
    broken.dashboards.orders.show.push({ flow: "shiping" }, { action: "ship-agin" }, { row: [{ events: { from: "order.pad" } }] });
    expect(review(broken).map(({ at, fix }) => `${at} ${fix ?? ""}`)).toEqual([
      'signals/order.paid.where[0].statu Did you mean "status"?',
      'flows/shipping.steps[1].within.is.carrier Did you mean "norpost"?',
      'monitors/money-held.watch.measure.sum Did you mean "total"?',
      'dashboards/orders.show[4].flow Did you mean "shipping"?',
      'dashboards/orders.show[5].action Did you mean "ship-again"?',
      'dashboards/orders.show[6].row[0].events.from Did you mean "order.paid"?',
    ]);
  });
});

