import { type EventContext, errorContext, type ErrorContext, eventContext, requestContext, type RequestContext, runContext, type RunContext } from "./context.ts";
import { field, jsonOf, type Field, type Fields, type KindOf, type OpenField, type ValueOf } from "./field.ts";
import { type BuiltIn, type Duration, type ProbeJson } from "../../sdk/json/index.ts";
import { written } from "./made.ts";
import { node, type SelectionNode, type SourceNode } from "./node.ts";
import { type Failure, type Job, type ParamsOf, type PayloadOf, pointed, type RoutePointer } from "./point.ts";
import { queryable, type Filter, type Queryable } from "./query.ts";
import { type FieldRef, type Sql } from "./sql.ts";

declare const declares: unique symbol;
/** Something that happens. It can start a flow or be one of its steps. `It` is what one of these is made of, typed by your code. */
export interface Signal<F extends Fields = Fields, It = unknown, Declared extends Fields = Fields> extends Queryable<F> {
  readonly happens: true;
  readonly it: It;
  /** The fields it adds, which `emit` asks for. Exists for the compiler only. */
  readonly [declares]?: Declared;
  where(...conditions: (Filter<F> | ((fields: { readonly [P in keyof F & string]: FieldRef }) => Sql))[]): Signal<F, It, Declared>;
}

const from = <F extends Fields, It, Declared extends Fields = Fields>(selection: SelectionNode, fields: F, it: It): Signal<F, It, Declared> => ({ happens: true, it, ...queryable(selection, fields, (narrower) => from<F, It, Declared>(narrower, fields, it)) });
const all = (source: SourceNode): SelectionNode => ({ source, where: [] });
const builtIn = <F extends Fields, It = EventContext>(id: BuiltIn, fields: F, it = eventContext() as It) => from(all({ is: "built-in", id }), fields, it);

// ── What Vigie records by itself. The same kind of value as your own ─────────────────────────────────────────────────

const always = { service: field.text("service.name"), release: field.text("service.version"), user: field.id("user.id").personal() };
/** The class of the error it ended with, or that it is about. */
const error = field.text("error.name");
const outcome = field.choice("outcome", ["succeeded", "failed", "skipped", "denied", "aborted"]);
const duration = field.duration("duration");

const allLogs = builtIn("logs", { ...always, event: field.text("operation"), level: field.choice("severity", ["trace", "debug", "info", "warn", "error", "fatal"]), message: field.text("body"), error });
export const logs = {
  ...allLogs,
  /** Those that carry this error, by its class. */
  of: <E extends Failure>(thing: E): Signal<(typeof allLogs)["fields"], ErrorContext<E extends abstract new (...args: never) => infer I ? I : Error>> => from(allLogs.where({ error: pointed(thing).name })[node], allLogs.fields, errorContext()),
};
const allRequests = builtIn("requests", { ...always, method: field.text("method"), route: field.text("route.pattern"), routeName: field.text("route.name"), status: field.number("status"), duration, outcome, reason: field.text("reason"), queries: field.number("db.queries"), error }, requestContext());
export const requests = {
  ...allRequests,
  /** Those of one route of your app: `requests.of(route("orders.pay"))`. */
  of: <R extends RoutePointer>(route: R): Signal<(typeof allRequests)["fields"], RequestContext<ParamsOf<R>>> => from(allRequests.where(route.name.includes("/") ? { route: route.name } : { routeName: route.name })[node], allRequests.fields, requestContext()),
};
const allTasks = builtIn("tasks", { ...always, kind: field.text("task.kind"), task: field.id("task.id"), key: field.id("task.key"), attempt: field.number("task.attempt"), waited: field.duration("task.waitMs"), duration, outcome, reason: field.text("reason"), type: field.text("taskOutcome.type"), code: field.text("taskOutcome.code"), error }, runContext());
export const tasks = {
  ...allTasks,
  /** Those of one job, by its class. `payload` has the type the job was given. */
  of: <J extends Job>(job: J): Signal<(typeof allTasks)["fields"], RunContext<PayloadOf<J>>> => from(allTasks.where({ kind: pointed(job).name })[node], allTasks.fields, runContext()),
};
/** The route or the job that made it, by the name it has in `requests` and `tasks`. */
const caller = { route: field.text("http.route"), kind: field.text("task.kind") };
export const calls = builtIn("calls", { ...always, ...caller, /** The name that the app gives it, or its address. */ provider: field.text("vigie.call.provider"), host: field.text("server.address"), /** What was asked of it: the name its client gives, or the path without its ids. */ operation: field.text("vigie.call.operation"), method: field.text("vigie.call.method"), status: field.number("http.response.status_code"), duration, outcome: field.choice("vigie.call.outcome", ["succeeded", "failed"]) });
export const statements = builtIn("statements", { ...always, ...caller, text: field.text("db.query.text"), duration });
/** Each command sent to a cache such as Redis. `key` has a star in place of ids: "session:*". */
export const cacheCalls = builtIn("cacheCalls", {
  ...always,
  command: field.text("vigie.cache.command"),
  key: field.text("vigie.cache.key"),
  /** Null when the app does not say it: nothing in Redis itself tells a miss from an empty value. */
  hit: field.flag("cache.hit"),
  duration,
  outcome: field.choice("vigie.cache.outcome", ["succeeded", "failed"]),
  reason: field.text("vigie.cache.reason"),
});
/** Each call to an AI model, whichever library made it. The cost is what the sender says, or the maker's price on that day; null when nobody knows it. */
export const modelCalls = builtIn("modelCalls", {
  ...always,
  provider: field.text("vigie.ai.provider"),
  model: field.text("vigie.ai.model"),
  /** The agent or the feature that made it, by the name it gives itself. */
  agent: field.text("vigie.ai.agent"),
  conversation: field.id("vigie.ai.conversation"),
  read: field.number("vigie.ai.read", "tokens"),
  /** The part of `read` that came from the provider's cache. */
  cached: field.number("vigie.ai.cached", "tokens"),
  wrote: field.number("vigie.ai.wrote", "tokens"),
  cost: field.money("vigie.ai.cost", "USD"),
  duration,
  firstWord: field.duration("vigie.ai.first"),
  /** Retried: it failed, and the same agent asked again later in the trace. Failed: it was the last try. */
  outcome: field.choice("vigie.ai.outcome", ["succeeded", "retried", "failed"]),
  /** Why the model stopped: "done", "tool" when it asks for one, "cut short" when it ran out of tokens, or "refused". */
  stop: field.text("vigie.ai.stop"),
  reason: field.text("vigie.ai.reason"),
});
const metrics = builtIn("metrics", { service: always.service, name: field.text("metric.name"), value: field.number("metric.value") });
const checks = builtIn("checks", { probe: field.id("probe.id"), up: field.flag("up"), status: field.number("status"), duration });

export const BUILT_INS = { logs, requests, tasks, calls, statements, cacheCalls, modelCalls, metrics, checks } satisfies Record<BuiltIn, Signal>;

/** What a signal is sent with. An id may be a number, and a time a `Date`: your own values, as they are. */
export type Sent<S extends Signal> = S extends Signal<Fields, unknown, infer Declared> ? { readonly [K in keyof Declared]: AsSent<Declared[K]> } : never;
export type AsSent<F extends Field> = KindOf<F> extends "id" ? string | number | null : KindOf<F> extends "time" ? Date | string | null : ValueOf<F>;

// ── Yours ────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** Your fields, then the ones of the signal it comes from. */
type Extended<P extends Fields, F extends Fields> = { readonly [K in keyof P | keyof F]: K extends keyof F ? F[K] : K extends keyof P ? P[K] : never };
const extend = <P extends Fields, F extends Fields>(parent: P, own: F) => ({ ...parent, ...own }) as Extended<P, F>;
type LogFields = (typeof logs)["fields"];

/**
 * Names something the app sends, and types it. `from` narrows a signal you have. Without it, the events of that name, which
 * `emit` sends. In `from`, the values of your own job or route can be fields: `fields: (run) => ({ order: field.id(run.payload.orderId) })`.
 */
export function signal<P extends Fields = LogFields, It = EventContext, const F extends Fields = {}>(id: string, options: { from?: Signal<P, It>; fields?: F | ((it: NoInfer<It>) => F); title?: string } = {}): Signal<Extended<P, F>, It, F> {
  const parent = options.from ?? (logs.where({ event: id }) as Signal<Fields, unknown> as Signal<P, It>);
  const { fields = {} as F, title } = options;
  const own = typeof fields === "function" ? fields(parent.it) : fields;
  written({ kind: "signals", id });
  return from(all({ is: "signal", id, of: parent[node], fields: jsonOf(own), title }), extend(parent.fields, own), parent.it);
}

type MetricFields = { service: OpenField<"text", string | null>; value: OpenField<"number", number | null> };
/** A metric, by the name it is sent under. What a counter adds up to is `.sum("value")`, a restart counted right. A level, such as memory, has no sum. */
export function metric<const F extends Fields = {}>(name: string, fields: F = {} as F): Signal<Extended<MetricFields, F>> {
  const { service, value } = metrics.fields;
  return from(all({ is: "signal", id: `metric:${name}`, of: metrics.where({ name })[node], fields: jsonOf(fields) }), extend({ service, value }, fields), eventContext());
}

/** An address Vigie checks by itself. Each check is an event, so uptime is one more thing to chart and to watch. */
export function probe(id: string, options: { url: string; title?: string; every?: Duration; expect?: ProbeJson["expect"] }) {
  const { up, status, duration } = checks.fields;
  return from(all({ is: "signal", id: `probe:${id}`, of: checks.where({ probe: id })[node], fields: {}, probe: { every: "1m", ...options } }), { up, status, duration }, eventContext());
}
