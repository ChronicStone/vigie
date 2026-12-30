import { afterEach, describe, expect, test } from "bun:test";
import { collect } from "../../sdk/collected.ts";
import { bytes, cents, component, count, defineEntity, defineError, defineJob, defineLogRenderer, event, field, flag, link, money, ms, percent, seconds, vigie } from "../../sdk/index.ts";
import { shared } from "../../sdk/runtime.ts";

/** What was defined in one test, and nothing of the others. */
let from = shared().defined.length;
afterEach(() => void (from = shared().defined.length));
const collected = () => collect({ told: [], defined: shared().defined.slice(from), around: [] });
const problems = () => collected().problems.map(({ at, says, fix }) => ({ at, says, fix }));
type It = any;

describe("a log that carries a field", () => {
  test("is a sentence, columns, and what its values are, by the path of each", () => {
    defineLogRenderer("payment", {
      title: ({ payment }) => `${payment.provider} ${payment.status}`,
      columns: ({ payment }) => ({ Amount: payment.amount, Tries: payment.attempts }),
      fields: { payment: { amount: money("EUR"), status: { bad: ["declined", "failed"] }, attempts: { bad: { above: 1 } }, ok: { bad: false }, tries: [{ name: { bad: ["late"] }, took: ms() }], sizes: [bytes()], bad: { bad: count(), as: { bad: ["x"] } } } },
    });
    const { app, problems } = collected();
    expect(problems).toEqual([]);
    expect(app.logs).toEqual({
      payment: {
        title: [{ ref: "payment.provider" }, " ", { ref: "payment.status" }],
        columns: { Amount: { ref: "payment.amount" }, Tries: { ref: "payment.attempts" } },
        fields: { "payment.amount": { kind: "money", unit: "EUR" }, "payment.status": { bad: ["declined", "failed"] }, "payment.attempts": { bad: { above: 1 } }, "payment.ok": { kind: "flag", bad: false }, "payment.tries[].name": { bad: ["late"] }, "payment.tries[].took": { kind: "ms" }, "payment.sizes[]": { kind: "bytes" }, "payment.bad.bad": { kind: "count" }, "payment.bad.as": { bad: ["x"] } },
      },
    });
  });

  test("keeps the order in which they are written, and is left out when there is none", () => {
    expect(collected().app).not.toHaveProperty("logs");
    for (const name of ["refund", "payment", "ai"]) defineLogRenderer(name, { title: name });
    expect(Object.keys(collected().app.logs!)).toEqual(["refund", "payment", "ai"]);
  });

  test("is a path and nothing else", () => {
    defineLogRenderer("payment.*", { title: "A payment" });
    expect(problems()).toEqual([{ at: "logs/payment.*", says: '"payment.*" is not a field that a log carries.', fix: 'Give its name, such as "payment" or "payment.refund".' }]);
  });

  test("a bad value is in the units that Vigie keeps, wherever `field` goes", () => {
    vigie.events("shop", { paid: event({ wait: field(seconds(), { bad: { above: 2 } }), ok: field(flag(), { bad: false }) }) });
    defineLogRenderer("call", { fields: { took: { as: ms(), bad: { above: 2000 } }, late: { as: seconds(), bad: { above: 2 } }, left: { as: percent(), bad: { below: 10 } }, paid: { as: cents("EUR"), bad: [500] } } });
    expect(collected().app.logs!.call!.fields).toEqual({ took: { kind: "ms", bad: { above: 2000 } }, late: { kind: "ms", times: 1000, bad: { above: 2000 } }, left: { kind: "percent", bad: { below: 10 } }, paid: { kind: "money", unit: "EUR", times: 0.01, bad: [5] } });
    expect(collect().app.events["shop.paid"]!.fields).toMatchObject({ wait: { kind: "ms", bad: { above: 2000 } }, ok: { kind: "flag", bad: false } });
  });
});

describe("what is read must be shown", () => {
  const Drawing = () => import("./nothing.ts" as string);
  const right: Record<string, (it: It) => unknown> = {
    template: ({ payment }) => `${payment.provider} ${payment.status}`,
    columns: ({ payment, user }) => ({ Amount: payment.amount, Who: user }),
    twice: ({ parcel }) => `${parcel.id} (${parcel.id})`,
    kept: ({ payment }) => { const p = payment.provider; return `${p} / ${p}`; },
    props: ({ parcel }) => [component(Drawing, { at: parcel.positions, id: parcel.id })],
    deep: ({ a }) => `${a.b.c} ${a.b.d}`,
    constant: () => "Webhook",
    whole: ({ payment }) => [component(Drawing, { payment })],
    // Nothing uses it, and nothing wrong is shown for it.
    // @ts-expect-error noUnusedParameters, which most apps do not have.
    // oxlint-disable-next-line no-unused-vars
    unused: ({ payment, user }) => `${payment.provider}`,
    // @ts-expect-error The same.
    // oxlint-disable-next-line no-unused-vars
    unusedInside: ({ payment: { provider, status } }) => `${provider}`,
    // @ts-expect-error The same.
    // oxlint-disable-next-line no-unused-vars
    unusedRenamed: ({ payment, user: who }) => `${payment.provider}`,
    renamed: ({ payment: { provider: from } }) => `${from}`,
    link: ({ parcel }) => [link("Follow it", `https://parcels.example/${parcel.id}`)],
  };
  const wrong: Record<string, [(it: It) => unknown, string]> = {
    truthy: [({ webhook }) => (webhook.signatureValid ? "Verified" : "Rejected"), "webhook.signatureValid"],
    above: [({ d }) => (d.bounced > 0 ? `${d.bounced} bounced` : "fine"), "d.bounced"],
    equals: [({ p }) => (p.status === "refused" ? "bad" : `${p.provider}`), "p.status"],
    and: [({ p }) => (p.failed && [component(Drawing, { id: p.id })]), "p.failed"],
    number: [({ p }) => `${p.amount / 100} EUR`, "p.amount"],
    template: [({ p }) => (p.failed ? `Refused ${p.id}` : `Paid ${p.id}`), "p.failed"],
    root: [({ failed }) => (failed ? "Refused" : "Paid"), "failed"],
    rootRenamed: [({ failed: is }) => (is ? "Refused" : "Paid"), "failed"],
    changed: [({ p }) => String(p.status).toUpperCase(), "p.status"],
    spread: [({ p }) => [component(Drawing, { ...p })], "p"],
  };
  const partOf = (given: unknown) => (typeof given === "string" ? "title" : Array.isArray(given) ? "show" : "columns");
  const probe: It = new Proxy(() => {}, { get: (_, key) => (key === Symbol.toPrimitive ? () => "x" : probe) });
  const define = (run: (it: It) => unknown) => { const part = partOf(run(probe)); shared().defined.length = from; defineLogRenderer("payment", { [part]: part === "show" ? (_: unknown, it: It) => run(it) : run }); return part; };

  for (const [name, run] of Object.entries(right)) test(`${name} is right`, () => { define(run); expect(problems()).toEqual([]); });
  for (const [name, [run, read]] of Object.entries(wrong)) {
    test(`${name} is wrong`, () => {
      // Behind the function that the test wraps it in, a name of its own is not looked for: `show` is written as people do.
      const part = define(run);
      expect(problems()).toEqual([{ at: `logs/payment.${part}`, says: `\`${read}\` is read in \`${part}\` but not shown.`, fix: "A definition has no values yet: say `bad` on the field, or use a component." }]);
    });
  }

  test("in every definition, and by the names of its own", () => {
    defineJob("SendInvoice", { title: ({ payload, attempt }) => (attempt ? `Again ${payload.id}` : `Invoice ${payload.id}`), columns: ({ id }) => ({ Run: id }), actions: () => [] });
    defineError("card_declined", { why: ({ error }: It) => (error.code === "lost" ? "The card is lost." : "The bank said no.") });
    defineEntity("order", { title: ({ number }: It) => `Order ${number}`, columns: ({ total, paid }: It) => ({ Total: paid ? total : "–" }) });
    expect(problems()).toEqual([
      { at: "jobs/SendInvoice.title", says: "`attempt` is read in `title` but not shown.", fix: "A definition has no values yet: say `bad` on the field, or use a component." },
      { at: "errors/card_declined.why", says: "`error.code` is read in `why` but not shown.", fix: "A definition has no values yet: write it without a condition." },
      { at: "entities/order.columns", says: "`paid` is read in `columns` but not shown.", fix: "A definition has no values yet: say `bad` on the field, or use a component." },
    ]);
  });
  test("a value inside something else is refused, for it would arrive as a mark and not as the value", () => {
    defineLogRenderer("parcel", { show: (page, { parcel }) => [component(Drawing, { of: { id: parcel.id } }), ...page] });
    expect(problems().map(({ says }) => says)).toEqual(["`of` holds a value that is not known yet inside something else."]);
  });
});
