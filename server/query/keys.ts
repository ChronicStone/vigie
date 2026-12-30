import { type FieldsJson, type FilterJson, type SignalJson } from "../../sdk/json/index.ts";
import { VISIT_FACTS } from "./visit-facts.ts";

/**
 * What a key stands for: "all:requests", "route:orders.pay", "event:checkout.paid". A key names a thing on every screen, and
 * it is the `from` of a question, so a block, an alert and an agent ask of the same thing in the same words.
 *
 * What is written here is what Vigie records of it by itself. A definition adds its own fields, under the same key.
 */
const text = (attribute: string, ...or: string[]) => ({ kind: "text" as const, attribute, ...(or.length && { or }) });
const ms = (attribute: string) => ({ kind: "duration" as const, attribute });

const JOB = { job: text("task.kind") } satisfies FieldsJson;
const { arrived: _arrived, saw: _saw, ...FACTS } = VISIT_FACTS;
const PAGE = {
  page: text("route.pattern"),
  ttfb: ms("vitals.ttfb"),
  lcp: ms("vitals.lcp"),
  inp: ms("vitals.inp"),
  cls: { kind: "reading", attribute: "vitals.cls" },
  hydration: ms("hydration.ms"),
  stayed: ms("page.stayedMs"),
  visit: { kind: "id", attribute: "page.visit" },
  ...FACTS,
} satisfies FieldsJson;
/** What a span of the app says of its end. */
export const LASTS = { duration: ms("duration"), outcome: { kind: "choice", attribute: "outcome", values: ["succeeded", "failed", "skipped", "denied", "aborted"] } } satisfies FieldsJson;

const pages: SignalJson = { from: "logs", where: [{ event: "page.viewed" }], fields: PAGE };
const ALL: Readonly<Record<string, SignalJson>> = {
  requests: { from: "requests", fields: {} },
  jobs: { from: "tasks", fields: JOB },
  calls: { from: "calls", fields: JOB },
  queries: { from: "statements", fields: { ...JOB, outcome: { kind: "choice", attribute: "vigie.statement.outcome", values: ["succeeded", "failed"] } } },
  logs: { from: "logs", fields: {} },
  models: { from: "modelCalls", fields: { written: { kind: "number", attribute: "vigie.ai.wrote", unit: "tokens" } } },
  pages,
  clicks: { from: "clicks", fields: {} },
  visits: { from: "visits", fields: {} },
  queues: { from: "queues", fields: {}, counts: null },
};
export const ALL_KEYS = Object.keys(ALL).map((id) => `all:${id}`);

/** "GET /orders/:id", "/orders/:id", or the name the app gave it. */
function routeNamed(id: string): FilterJson {
  const [, method, route] = /^([A-Z]+) (\/.*)$/.exec(id) ?? [];
  return route ? { method: method!, route } : id.startsWith("/") ? { route: id } : { routeName: id };
}

/** `button "Pay now"`, as a page says it, is Pay now. */
export const wordsOn = (click: string) => /^[a-z]+ "(.*)"$/s.exec(click)?.[1] ?? click;

/** What the checks of an address say. `probe`: the name they are kept under. */
export const checksOf = (probe: string): SignalJson => ({ from: "checks", where: [{ probe }], fields: { outcome: { kind: "choice", attribute: "vigie.check.outcome", values: ["succeeded", "failed"] } } });

/** What was recorded of one thing. Undefined when this is no key. */
export function recordedAs(key: string): SignalJson | undefined {
  const cut = key.indexOf(":");
  if (cut < 1) return undefined;
  const [is, id] = [key.slice(0, cut), key.slice(cut + 1)];
  switch (is) {
    case "all": return Object.hasOwn(ALL, id) ? ALL[id] : undefined;
    case "event": return { from: "logs", where: [{ event: id }], fields: {} };
    case "span": return { from: "logs", where: [{ event: id }], fields: LASTS };
    case "job": return { from: "tasks", where: [{ kind: id }], fields: JOB };
    case "route": return { from: "requests", where: [routeNamed(id)], fields: {} };
    case "page": return { from: "all:pages", where: [{ page: id }], fields: {} };
    case "click": return { from: "clicks", where: [{ name: wordsOn(id) }], fields: {} };
    // Its checks are kept under the name of the alert that asks for them, which the definitions know.
    case "address": return checksOf(key);
    case "call": return { from: "calls", where: [{ host: id }], fields: JOB };
    // Its own name, and that of each amount it was given, are known by who defined it.
    case "gauge": return { from: "metrics", where: [{ name: id }], fields: { value: { kind: "reading", attribute: "metric.value" } }, counts: null };
    case "counter": return { from: "metrics", where: [{ name: id }], fields: { value: { kind: "number", attribute: "metric.value" } }, counts: "value" };
    case "histogram": return { from: "metrics", where: [{ name: id }], fields: { value: { kind: "number", attribute: "metric.value" } } };
    default: return undefined;
  }
}
