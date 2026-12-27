import { expect, test } from "bun:test";
import { z } from "zod";
import { check } from "../../server/contract/check.ts";
import { queryJson } from "../../server/contract/schemas.ts";
import { closest } from "../../server/contract/suggest.ts";
import { type ManifestJson } from "../../sdk/json/index.ts";

const problems = (checked: { ok: true } | { ok: false; problems: { at: string; says: string; fix?: string }[] }) => (checked.ok ? "ok" : checked.problems.map(({ at, says, fix }) => [at, says, fix].filter(Boolean).join(" | ")).join("\n"));
const late = { watch: { from: "shipping", where: [{ state: ["stuck", "failed"] }], measure: "count", by: ["carrier"] }, when: { above: 5, within: "1d" }, notify: ["logistics"] };

test("a question is accepted as people and agents write it", () => {
  expect(problems(check.query({ from: "requests", where: [{ status: { below: 500 }, route: "/checkout" }], measure: { p95: "duration" }, by: ["release"], over: "5m", top: 5 }))).toBe("ok");
  expect(problems(check.query({ from: "order.paid", rows: ["order", "total"], limit: 20 }))).toBe("ok");
  expect(problems(check.query({ $sql: { texts: ["SELECT count() FROM ", " WHERE total > ", ""], holes: [{ from: "order.paid" }, { value: 200 }] } }))).toBe("ok");
});

test("a mistake names its place, what is wrong, and what was meant", () => {
  expect(problems(check.query({ from: "requests", mesure: "count" }))).toBe('"mesure" is not known here. | Did you mean "measure"?');
  expect(problems(check.query({ from: "requests", measure: { summ: "total" } }))).toBe('measure | "summ" is not known here. | Did you mean "sum"?');
  expect(problems(check.query({ from: "requests", where: [{ status: { beloww: 500 } }], measure: "count" }))).toBe('where[0].status | "beloww" is not known here. | Did you mean "below"?');
  expect(problems(check.monitor({ ...late, when: { above: 5, within: "15 min" } }))).toBe('when.within | Not a duration. Write "30s", "15m", "48h" or "7d".');
  expect(problems(check.monitor({ ...late, when: { treshold: 5 } }))).toBe('when | "treshold" is not known here. | Use one of: above, below, unusual, keep.');
  expect(problems(check.dashboard({ show: [{ row: [{ ask: { from: "requests", measure: "count" }, as: "lignes" }] }] }))).toStartWith('show[0].row[0].as | "lignes" is not one of them. | Did you mean "lines"?');
  expect(problems(check.action({ does: { post: "https://shop.example" }, needs: "task:act" }))).toBe('needs | "task:act" is not one of them. | Did you mean "tasks:act"?');
  expect(problems(check.flow({ by: "order", start: { from: "order.paid" }, steps: [] }))).toBe("steps | A flow needs at least one step.");
});

test("what makes no sense is refused, even when each part is well written", () => {
  expect(problems(check.monitor({ ...late, watch: { ...late.watch, over: "5m" } }))).toBe("watch | An alert compares one value. Remove `over`: `within` already says how far to look.");
  expect(problems(check.monitor({ ...late, when: { above: 5, within: "-5m" } }))).toBe("when.within | A duration is longer than zero.");
  expect(problems(check.query({ $sql: { texts: ["SELECT 1"], holes: [{ value: 1 }] } }))).toBe("$sql | SQL needs one more text than it has holes.");
  expect(problems(check.action({ does: { post: "https://shop.example" } }))).toBe("needs | This is missing.");
});

test("a metric is made from two others at most, and each is a plain one", () => {
  const two = { from: "requests", measure: "count", dividedBy: { from: "tasks", measure: "count" } };
  expect(check.query({ ...two, percent: true }).ok).toBe(true);
  for (const wrong of [{ ...two, minus: two.dividedBy }, { from: "requests", measure: "count", percent: true }, { ...two, per: "request" }, { ...two, dividedBy: { ...two.dividedBy, dividedBy: two.dividedBy } }, { ...two, dividedBy: { ...two.dividedBy, by: ["service"] } }]) expect(check.query(wrong).ok, JSON.stringify(wrong)).toBe(false);
});

test("a manifest carries every kind of definition, and nothing it does not know", () => {
  const manifest: ManifestJson = {
    format: 1,
    signals: { "order.paid": { from: "requests", where: [{ route: "/orders/:id/pay" }], fields: { order: { kind: "id", attribute: "order.id" }, total: { kind: "money", attribute: "order.total", currency: "EUR" }, card: { kind: "secret", attribute: "card.number" } } } },
    flows: { shipping: { by: "order", start: { from: "order.paid" }, steps: [{ name: "shipped", on: { from: "order.shipped" }, within: { by: "carrier", default: "48h", is: { norpost: "96h" } } }] } },
    probes: { shop: { url: "https://shop.example", every: "1m", expect: { status: 200 } } },
    dashboards: { orders: { show: [{ flow: "shipping" }, { action: "ship-again" }] } },
    monitors: { late: { watch: { from: "shipping", measure: "count" }, when: { keep: 98, over: "30d" } } },
    actions: { "ship-again": { does: { code: true }, needs: "tasks:act", with: { order: { kind: "id", attribute: "order.id" } } } },
    entities: { order: { ids: ["order.id"], name: ["Order ", { ref: "number" }], load: { code: true } } },
    jobs: { SendInvoice: { owner: "billing", says: ["Order ", { ref: "task.payload.orderId" }], show: [{ entity: "order", id: [{ ref: "task.payload.orderId" }] }, { rest: [] }] } },
    routes: {},
    errors: { PaymentRefused: { problem: false, why: ["The bank refused the card."] } },
    screens: { home: [{ built: "now" }, { rest: ["machines"] }] },
    components: {},
    project: { id: "shop", notify: { ops: { slack: "OPS_SLACK_URL" } } },
    schedules: { nightly: { runs: { from: "tasks", where: [{ kind: "invoice.send" }] }, clock: { at: "02:00", timezone: "Europe/Paris", on: ["mon"] }, late: "30m" } },
  };
  expect(problems(check.manifest(manifest))).toBe("ok");
  expect(check.manifest(JSON.parse(JSON.stringify(manifest)))).toEqual({ ok: true, value: manifest });
  expect(problems(check.manifest({ ...manifest, format: 2 }))).toStartWith("format");
  expect(problems(check.manifest({ ...manifest, monitors: { "too.slow": { watch: { from: "requests", measure: { p95: "duration" } }, when: { above: "2s", within: "15m" } } } }))).toBe('monitors/too.slow.when.above | This takes a number, and got "2s".');
  expect(problems(check.manifest({ ...manifest, signals: { "a b": { from: "requests", fields: {} } } }))).toStartWith("signals/a b | An id starts with a letter");
});

test("the API and agents get the same contract as a JSON schema", () => {
  expect(JSON.stringify(z.toJSONSchema(queryJson, { io: "input" }))).toContain('"measure"');
});

test("a suggestion is given only when it is close", () => {
  expect(closest("carier", ["order", "carrier", "total"])).toBe("carrier");
  expect(closest("weather", ["order", "carrier", "total"])).toBeUndefined();
});
