import { afterAll, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { count, defineEvent, defineLogRenderer, event, field, money, seconds, vigie } from "../../sdk/index.ts";
import * as sdk from "../../sdk/index.ts";
import { logAsCode } from "../../server/definitions/as-code.ts";
import { Reader } from "../../server/definitions/looks.ts";
import { understood } from "../../server/definitions/understood.ts";
import { tellsOf } from "../../server/lib/line-tells.ts";
import { defined } from "../support/defined.ts";

const readerOf = (write: () => void) => { const { app, problems } = defined(write); expect(problems).toEqual([]); return new Reader(understood(app), "production"); };
const payments = () => defineLogRenderer("payment", {
  title: ({ payment }) => `${payment.provider} ${payment.status}`,
  columns: ({ payment }) => ({ Amount: payment.amount, Tries: payment.attempts }),
  fields: { payment: { amount: money("EUR"), status: { bad: ["declined", "failed"] }, attempts: { bad: { above: 1 } } } },
});
const paid = { "payment.provider": "stripe", "payment.status": "declined", "payment.amount": "84.5", "payment.currency": "USD", "payment.attempts": "3" };

describe("how a log is drawn", () => {
  test("a title, columns in their units, and what is bad", () => {
    const { title, columns } = readerOf(payments).of(paid).drawn();
    // The currency beside an amount is the one it is in, whatever the definition says when there is none.
    expect({ title, columns }).toEqual({ title: "stripe declined", columns: [{ label: "Amount", says: "$84.50", field: "payment.amount" }, { label: "Tries", says: "3", bad: true, field: "payment.attempts" }] });
  });
  test("what is missing is not drawn: no title with a hole, no empty column", () => {
    const { "payment.status": _, "payment.amount": __, ...some } = paid;
    const { title, columns } = readerOf(payments).of(some).drawn();
    expect(title).toBeNull();
    expect(columns.map(({ label }) => label)).toEqual(["Tries"]);
    expect(readerOf(payments).of({ ...paid, "payment.status": "" }).drawn().title).toBeNull();
  });
  test("zero and false are there, and a log without the field is left alone", () => {
    const read = readerOf(() => defineLogRenderer("check", { title: ({ check }) => `${check.n} found`, columns: ({ check }) => ({ Verified: check.ok }), fields: { check: { n: count(), ok: { bad: false } } } }));
    expect(read.of({ "check.n": "0", "check.ok": "false" }).drawn()).toMatchObject({ title: "0 found", columns: [{ says: "No", bad: true }] });
    expect(read.of({ checked: "1", "checks.n": "2" }).drawn()).toMatchObject({ title: null, columns: [] });
  });
  test("several match: all are drawn, and the first title that is whole wins", () => {
    const read = readerOf(() => { defineLogRenderer("parcel", { title: ({ parcel }) => `Parcel ${parcel.id}`, columns: ({ parcel }) => ({ Status: parcel.status }) }); payments(); });
    expect(read.of({ ...paid, "parcel.id": "PL-1", "parcel.status": "ready" }).drawn()).toMatchObject({ title: "Parcel PL-1", columns: [{ label: "Status" }, { label: "Amount" }, { label: "Tries" }] });
    expect(read.of({ ...paid, "parcel.status": "ready" }).drawn().title).toBe("stripe declined");
  });
  test("an event of the app is drawn by its own definition, wherever its lines are", () => {
    const read = readerOf(() => { const shop = vigie.events("order", { paid: event({ total: money("EUR"), wait: field(seconds(), { bad: { above: 2 } }) }) }); defineEvent(shop.paid, { title: ({ total }) => `Paid ${total}`, columns: ({ wait }) => ({ Waited: wait }) }); });
    // An event is sent in the units that Vigie keeps.
    expect(read.of({ operation: "order.paid", total: "12", "total.currency": "EUR", wait: "3000" }).drawn()).toMatchObject({ title: "Paid €12.00", columns: [{ label: "Waited", says: "3 s", bad: true }] });
  });
  test("a value of a log is as its logger wrote it: seconds are seconds", () => {
    const read = readerOf(() => defineLogRenderer("call", { columns: ({ call }) => ({ Took: call.took }), fields: { call: { took: { as: seconds(), bad: { above: 2 } } } } }));
    expect(read.of({ "call.took": "3" }).drawn().columns).toMatchObject([{ says: "3 s", bad: true }]);
    expect(read.of({ "call.took": "1.5" }).drawn().columns[0]!.bad).toBeUndefined();
  });
});

describe("with nothing written", () => {
  const read = new Reader({}, "production");
  test("a list of things alike is a table, and its count where there is one line", () => {
    const rejected = JSON.stringify([{ line: 14, reason: "No price" }, { line: 97, reason: "Unknown SKU", why: { code: 3 } }]);
    const said = read.of({ "import.rejected": rejected });
    expect(said.said("import.rejected")).toEqual({ says: "2" });
    expect(said.written()["import.rejected"]).toEqual({ table: { of: 2, heads: [{ label: "line", isNumber: true }, { label: "reason", isNumber: false }, { label: "why.code", isNumber: true }], rows: [[{ says: "14" }, { says: "No price" }, null], [{ says: "97" }, { says: "Unknown SKU" }, { says: "3" }]] } });
  });
  test("the longest words give their room up, and never a date or an id", () => {
    const rows = JSON.stringify([{ at: "2026-12-29T10:00:00.000Z", id: "a".repeat(80), note: "Two boxes were open when they came in.", shelf: "A0", counted: 12 }]);
    expect((read.of({ rows }).written().rows as { table: { heads: { gives?: true }[] } }).table.heads.map(({ gives }) => gives)).toEqual([undefined, undefined, true, undefined, undefined]);
  });
  test("things that each have a time and little to say are steps, and with more to say a table", () => {
    const at = (hour: number) => new Date(Date.UTC(2026, 11, 29, hour)).toISOString();
    const stops = (more = {}, many = 3) => ({ stops: JSON.stringify(Array.from({ length: many }, (_, i) => ({ at: at(i), town: `Town ${i}`, lat: 45.7, lon: 4.8, ...more }))) });
    const steps = (attrs: Record<string, string>) => (read.of(attrs).written().stops as { steps?: { of: number; rows: { at: number; says: string }[] } }).steps;
    // Where it is on a map is no word.
    expect(steps(stops({}, 2))).toEqual({ of: 2, rows: [{ at: Date.parse(at(0)), says: "Town 0" }, { at: Date.parse(at(1)), says: "Town 1" }] });
    expect(steps(stops({ boxes: 4 }))!.rows[0]).toMatchObject({ says: "Town 0", more: "boxes 4" });
    expect(steps(stops({ level: "error" }))!.rows[0]).toMatchObject({ bad: true });
    expect(steps(stops({ a: 1, b: 2, c: 3 }))).toBeUndefined();
    const long = steps(stops({}, 300))!;
    expect([long.of, long.rows.length, long.rows.at(-1)!.says]).toEqual([300, 100, "Town 299"]);
  });
  test("what changed says both, as our own form or as evlog has it", () => {
    expect(read.of({ "changes.price": "[10,12]", "changes.stock": "[4,null]", sizes: "[10,12]" }).written()).toEqual({ "changes.price": { before: "10", after: "12" }, "changes.stock": { before: "4", after: "nothing" } });
    expect(read.of({ "audit.changes.before.price": "10", "audit.changes.after.price": "12" }).written()).toEqual({ "audit.changes.after.price": { before: "10", after: "12" } });
  });
  test("the names that libraries share have their figures, and no title", () => {
    const { title, columns } = read.of({ "ai.model": "small-1", "ai.inputTokens": "4210", "ai.outputTokens": "612", "ai.cost": "0.5", "ai.totalDurationMs": "3120" }).drawn();
    expect(title).toBeNull();
    expect(columns.map(({ label, says }) => [label, says])).toEqual([["Model", "small-1"], ["Tokens", "4,210 in, 612 out"], ["Cost", "$0.50"], ["Took", "3.12 s"]]);
    expect(read.of({ "gen_ai.request.model": "small-1", "gen_ai.usage.input_tokens": "9" }).drawn().columns.map(({ label }) => label)).toEqual(["Model"]);
  });
  test("a request keeps its room for who and what: what it asked of its database has units, and no column", () => {
    expect(read.of({ "db.queries": "5", "db.durationMs": "12" }).drawn().columns).toEqual([]);
  });
  test("a definition on the same field replaces ours", () => {
    expect(readerOf(() => defineLogRenderer("ai", { columns: ({ ai }) => ({ Feature: ai.feature }) })).of({ "ai.model": "small-1", "ai.feature": "search" }).drawn().columns.map(({ label }) => label)).toEqual(["Feature"]);
  });
});

test("in a line, what the app chose comes first and is said once", () => {
  const read = readerOf(payments).of(paid).drawn();
  expect(tellsOf({ ...paid, "order.id": "7816" }, read.title!, read)).toEqual([["amount", "$84.50", undefined], ["tries", "3", true], ["order", "7816"]]);
});
test("a component gets the values themselves", () => {
  const read = new Reader({}, "production").of({ "payment.amount": "84.5", "payment.id": "42", "payment.card.last": "4242", "payment.ok": "true", lines: "[1,2]" });
  expect(read.real("payment", { "payment.id": "text" })).toEqual({ amount: 84.5, id: "42", card: { last: 4242 }, ok: true });
  expect(read.real("lines", {})).toEqual([1, 2]);
  expect(read.real("nothing", {})).toBeUndefined();
});

describe("as code", () => {
  const out = realpathSync(mkdtempSync(join(tmpdir(), "vigie-log-code-")));
  afterAll(() => rmSync(out, { recursive: true, force: true }));
  const LOGS: Record<string, Record<string, string>> = {
    payment: paid,
    import: { "import.file": "lamps.csv", "import.rows": "1200", "import.rejected": '[{"line":14,"reason":"No price","amount":4,"currency":"EUR"}]' },
    cart: { cart: "12" },
    webhook: { "webhook.from": "stripe", "webhook.headers.stripe-signature": "x", "webhook.ok": "false" },
    batch: { "batch.id": "4812", "batch.tags": '["spring","sale"]', "batch.sizes": "[1,2]", "batch.odd": '[1,"two"]' },
    "x-parcel": { "x-parcel.id": "PL-1", "x-parcel.took_ms": "12", "x-parcel.2nd": "yes" },
  };
  test("says real names, no value, and a unit only where the log says it", () => {
    expect(logAsCode("payment", paid)).toBe(`import { defineLogRenderer, money } from "@vigiejs/sdk";

defineLogRenderer("payment", {
  title: ({ payment }) => \`\${payment.provider} \${payment.status}\`,
  columns: ({ payment }) => ({ Amount: payment.amount, Attempts: payment.attempts }),
  // A number says nothing of its unit. payment.attempts: is it ms(), bytes() or money("EUR")? A count needs nothing.
  fields: { payment: { amount: money("USD") } },
});
`);
    expect(logAsCode("nothing", paid)).toBeUndefined();
  });
  test("compiles as it is, and draws the log it came from", async () => {
    const root = resolve(import.meta.dir, "../..");
    for (const [name, attrs] of Object.entries(LOGS)) {
      const code = logAsCode(name, attrs)!;
      writeFileSync(join(out, `${name}.ts`), code);
      const plain = new Bun.Transpiler({ loader: "ts" }).transformSync(code.replace(/^import .*$/m, ""));
      const read = readerOf(() => void new Function(...Object.keys(sdk), plain)(...Object.values(sdk))).of(attrs);
      const { title, columns } = read.drawn();
      expect([name, Boolean(title), columns.length > 0]).toEqual([name, name !== "cart", true]);
    }
    writeFileSync(join(out, "tsconfig.json"), JSON.stringify({ extends: join(root, "tsconfig.json"), compilerOptions: { noEmit: true, typeRoots: [join(root, "node_modules/@types")], types: ["bun"], paths: { "@vigiejs/sdk": [join(root, "sdk/index.ts")] } }, include: ["*.ts"] }));
    const compiler = Bun.spawn([join(root, "node_modules/.bin/tsrs"), "-p", out], { stdout: "pipe", cwd: out });
    expect((await new Response(compiler.stdout).text()).split("\n").filter((line) => line.startsWith(out) || /^[\w-]+\.ts/.test(line))).toEqual([]);
    expect(await compiler.exited).toBe(0);
  }, 60_000);
});
