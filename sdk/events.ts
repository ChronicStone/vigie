import { ambient, define, given as contexts, learn, quietly, say, shared, to, type Begun, type Told, type Wire, within } from "./runtime.ts";
import { type Fields, given, type InputOf, type Meaning, type Schema, smallest } from "./schema.ts";
import { type Kept } from "./words.ts";

// ── What one gives ───────────────────────────────────────────────────────────────────────────────────────────────────

type Flat<T> = { [K in keyof T]: T[K] } & {};
type Given = { readonly "~given": true };
/** A field that may be left out: it is optional, or the context has it. */
type Loose<F> = { [K in keyof F]: F[K] extends Given ? K : undefined extends InputOf<F[K]> ? K : never }[keyof F];
export type Values<F> = Flat<{ [K in Exclude<keyof F, Loose<F>>]: InputOf<F[K]> } & { [K in Loose<F>]?: InputOf<F[K]> | undefined }>;
type Args<F> = {} extends Values<F> ? [values?: Values<F>] : [values: Values<F>];
type KindOf<S> = S extends { readonly "~vigie": { readonly kind: infer K } } ? K : never;
type AmountKind = "money" | "ms" | "bytes" | "percent" | "count" | "measure";
/** Written with `keyof`, so that an error lists the names, not the name of this type. */
export type Of<F, Is> = keyof { [K in keyof F as [KindOf<F[K]>] extends [never] ? never : KindOf<F[K]> extends Is ? K & string : never]: 1 };
export type Amounts<F> = Of<F, AmountKind>;
type Lasting<F> = Of<F, "ms">;

// ── What can be said: five things, and one verb each ─────────────────────────────────────────────────────────────────

declare global {
  namespace Vigie {
    /** `/// <reference types="@vigiejs/sdk/client" />` adds `client: true`: the code around it runs in a page. */
    interface Here {}
  }
}
/** In a page, what only the server may send asks for something nobody has: the sentence that says what to do. */
type InPage<Yes, No> = Vigie.Here extends { client: true } ? Yes : No;
type Fired<Client, Id extends string, A extends unknown[]> = InPage<[Client] extends [true] ? A : [never: `Only the server sends ${Id}. To send it from a page too, write { client: true } after its fields.`, ...any[]], A>;

declare const of: unique symbol;
export interface Said<F = Fields> { readonly "~vigie": Told; /** For the compiler only. */ readonly [of]?: F }
/** Something that happens. */
export interface Event<Id extends string = string, F = Fields, Client = boolean> extends Said<F> { emit(...values: Fired<Client, Id, Args<F>>): void }
/** Something that takes time. How long, and how it ended, are measured. */
export interface Span<Id extends string = string, F = Fields, Client = boolean> extends Said<F> {
  /** Runs the work, and gives back what it gives. What it throws is noted, and thrown again. */
  run<T>(...args: Fired<Client, Id, {} extends Values<F> ? [work: (span: Running<Values<F>, Lasting<F>>) => T] | [values: Values<F>, work: (span: Running<Values<F>, Lasting<F>>) => T] : [values: Values<F>, work: (span: Running<Values<F>, Lasting<F>>) => T]>): T;
  /** For what no function holds, such as a stream or a screen: `using span = answer.start({ … })`. */
  start(...values: Fired<Client, Id, Args<F>>): Started<Values<F>, Lasting<F>>;
}
/** A level, read now and then: how many wait, how full it is. */
export interface Gauge<Id extends string = string, F = Fields> extends Said<F> { set(...values: InPage<[never: `Only the server sets ${Id}: a page is one visitor among many. Send an event or add to a counter.`], Args<F>>): void }
/** What adds up, and is too frequent to be an event each. */
export interface Counter<Id extends string = string, F = Fields, Client = boolean> extends Said<F> { add(...values: Fired<Client, Id, Args<F>>): void }
/** Many values of which only the spread matters. */
export interface Histogram<Id extends string = string, F = Fields, Client = boolean> extends Said<F> { record(...values: Fired<Client, Id, Args<F>>): void }

/** What it holds, and the parts whose time it keeps. */
export interface Running<V, Part extends string = string> {
  /** What is only known now. Any field, as often as you like: the last one stays. */
  set(values: Partial<V>): void;
  /** One part of it. When a field of the span has this name and is a `ms()`, it holds how long the part took. */
  step<T>(name: Part | (string & {}), work: () => T): T;
}
export interface Started<V, Part extends string = string> extends Running<V, Part>, Disposable { end(): void; fail(error: unknown): void }

// ── What one writes ──────────────────────────────────────────────────────────────────────────────────────────────────

type Sent<C> = Kept & { /** A page may send it too, with a key that anyone can read. */ client?: C };
export interface Draft<K extends Told["is"] = Told["is"], F = Fields, Client = boolean> { readonly draft: K; readonly fields: F; readonly options: Sent<Client> }
/** Says nothing of its fields on purpose: TypeScript would read them from here instead of from what you wrote. */
type AnyDraft = { readonly draft: Told["is"]; readonly fields: object; readonly options: object };
/** A level or a count of nothing: said at the field that is there instead. */
type Measured<F> = [Amounts<F>] extends [never] ? { readonly [K in keyof F]: `Nothing to measure: "${K & string}" has no unit. Add an amount, such as waiting: count().` } : F;

/* @__NO_SIDE_EFFECTS__ */
const draft = (is: Told["is"]) => (fields: Fields = {}, options: Sent<boolean> = {}): never => ({ draft: is, fields, options }) as never;
/** `event({ order: z.string(), total: money("EUR") })`, sent with `.emit()`. */
export const event: <const F extends Fields = {}, const C extends boolean = false>(fields?: F, options?: Sent<C>) => Draft<"event", F, C> = /* @__PURE__ */ draft("event");
/** Sent with `.run(values, work)`. */
export const span: <const F extends Fields = {}, const C extends boolean = false>(fields?: F, options?: Sent<C>) => Draft<"span", F, C> = /* @__PURE__ */ draft("span");
/** Told with `.set()`. Of one entity, so only a server has one. */
export const gauge: <const F extends Fields>(fields: F & Measured<F>, options?: Kept) => Draft<"gauge", F, false> = /* @__PURE__ */ draft("gauge");
/** Told with `.add()`. Without an amount, it counts the calls. */
export const counter: <const F extends Fields = {}, const C extends boolean = false>(fields?: F, options?: Sent<C>) => Draft<"counter", F, C> = /* @__PURE__ */ draft("counter");
/** Told with `.record()`. */
export const histogram: <const F extends Fields, const C extends boolean = false>(fields: F & Measured<F>, options?: Sent<C>) => Draft<"histogram", F, C> = /* @__PURE__ */ draft("histogram");

type Made<D, Id extends string> =
  D extends Draft<"event", infer F, infer C> ? Event<Id, F, C>
  : D extends Draft<"span", infer F, infer C> ? Span<Id, F, C>
  : D extends Draft<"gauge", infer F, any> ? Gauge<Id, F>
  : D extends Draft<"counter", infer F, infer C> ? Counter<Id, F, C>
  : D extends Draft<"histogram", infer F, infer C> ? Histogram<Id, F, C>
  : never;

/** Said by Vigie of every event: one of yours by that name would hide it. */
type Taken = "service" | "release" | "environment" | "version" | "level" | "message" | "time" | "operation" | "user";
type Own<D> = { readonly [K in keyof D]: D[K] extends { readonly fields: infer F } ? { readonly fields: { readonly [N in keyof F]: N extends Taken ? `Vigie says the ${N} of every event. Take another word for this one.` : unknown } } : unknown };
/** Said by Vigie itself. */
type Free<N extends string> = N extends "page" ? "The names in page. are those that Vigie sends by itself. Take another word." : N;
/** What one part of your app says. Its name goes in front: `checkout.paid`. The words at the end are for all of them: who looks after them, their icon. */
/* @__NO_SIDE_EFFECTS__ */
export function events<const N extends string, const D extends Readonly<Record<string, AnyDraft>>>(name: Free<N>, drafts: D & Own<D>, all: Omit<Kept, "good"> = {}): { readonly [K in keyof D]: Made<D[K], `${N}.${K & string}`> } {
  return Object.fromEntries(Object.entries(drafts as unknown as Record<string, Draft>).map(([key, { draft: is, fields, options }]) => {
    const told: Told = { is, id: `${name}.${key}`, fields, ...options, client: options.client === true, icon: options.icon ?? all.icon, owner: options.owner ?? all.owner, group: options.group ?? all.group ?? all.label, about: { id: name, ...all } };
    define(told);
    return [key, { "~vigie": told, ...VERBS[is](told) }];
  })) as never;
}

// ── Said once for all ────────────────────────────────────────────────────────────────────────────────────────────────

export interface Context<F> {
  /** To put in an event: `{ ...tenant.fields, feature: text() }`. The event does not ask for them. */
  readonly fields: { readonly [K in keyof F]: F[K] & Given };
  /** On a server: true for this work and all it awaits, and for nobody else. */
  run<T>(values: Partial<Values<F>>, work: () => T): T;
  /** On a server, for the rest of this request or this job, and for nobody else: outside of them it is left out, unless it is a function, which is for the whole process. In a page, until it is set again. A function is read each time. */
  set(values: Partial<Values<F>> | (() => Partial<Values<F>>)): void;
}
/** What your app says once: the customer, the plan, the engine. Its events carry it, and so do the requests, the jobs and the pages that Vigie records. */
/* @__NO_SIDE_EFFECTS__ */
export function context<const F extends Fields>(fields: F): Context<F> {
  const name = Object.keys(fields).join();
  shared().around.set(name, fields);
  shared().carried.set(name, () => wire({ id: name, fields }, contexts(), true));
  return {
    fields: Object.fromEntries(Object.entries(fields).map(([key, schema]) => [key, given(schema)])) as never,
    run: (values, work) => within({ context: { ...ambient().context, ...(values as Wire) } }, work),
    set: (values) => learn(name, values as Wire | (() => Wire)),
  };
}

// ── What runs ────────────────────────────────────────────────────────────────────────────────────────────────────────

const meaning = (schema: Schema): Meaning => (schema as { "~vigie"?: Meaning })["~vigie"] ?? {};
/** Only what was declared leaves, checked by its schema, in the unit Vigie keeps. A schema never changes a value. */
export function wire({ id, fields }: Pick<Told, "id" | "fields">, values: Wire, partly = false): Wire {
  const out: Wire = {};
  let around: Wire | undefined;
  for (const name in fields) {
    const schema = fields[name]!;
    const { given, times, cents, kind, unit } = meaning(schema);
    const value = values[name] ?? (given && !partly ? (around ??= contexts())[name] : undefined);
    if (value === undefined || value === null) {
      if (!partly && values[name] === undefined && !given && !Reflect.has(values, name) && refuses(schema, undefined)) say(`${id}: "${name}" is missing. The rest is sent.`);
      continue;
    }
    const why = refuses(schema, value);
    if (why) { say(`${id}: "${name}" is left out. ${why}`); continue; }
    if (kind === "money") {
      const { amount, currency } = typeof value === "object" ? (value as { amount: number; currency: string }) : { amount: value as number, currency: unit! };
      out[name] = cents ? Math.round(amount * smallest(currency) * 1e4) / 1e4 : amount;
      out[`${name}.currency`] = currency.toUpperCase();
    } else out[name] = value instanceof Date ? value.toISOString() : times ? (value as number) * times : value;
  }
  return out;
}
/** Why a schema says no. One that has to wait for its answer is not asked. */
function refuses(schema: Schema, value: unknown): string | undefined {
  const result = schema["~standard"].validate(value);
  return result instanceof Promise ? undefined : result.issues?.[0]?.message;
}
const allowed = (told: Told, side: "server" | "client") => told.client || side === "server" || void say(`Only the server sends ${told.id}, so nothing was sent. To send it from a page too, write { client: true } after its fields.`, "error");

const once = (told: Told, how: "emit" | "measure") => (values: Wire = {}) => {
  let fields: Wire | undefined;
  quietly(() => { fields = wire(told, values); });
  if (fields) { const [sent, at, time] = [fields, ambient(), Date.now()]; to(told.id, (runtime) => void (allowed(told, runtime.side) && within(at, () => runtime[how](told, sent, values, time)))); }
};
/** Ends when the work ends. A promise is waited for, and what it threw is thrown again. */
export function settle<T>(work: () => T, end: (failed?: { is: unknown }) => void): T {
  const fail = (is: unknown): never => { end({ is }); throw is; };
  let result: T;
  try { result = work(); } catch (error) { return fail(error); }
  if (typeof (result as { then?: unknown } | undefined)?.then !== "function") return (end(), result);
  return (result as unknown as Promise<unknown>).then((value) => (end(), value), fail) as T;
}
const NOWHERE: Begun = { within: (work) => work(), step: (_, work) => work(), end() {} };
function begin(told: Told, known: Wire) {
  const values = { ...known };
  let begun = NOWHERE;
  let over = false;
  const time = Date.now();
  to(told.id, (runtime) => { if (!over && allowed(told, runtime.side)) begun = runtime.begin(told, values, time); });
  const end = (failed?: { is: unknown }) => { if (!over) { over = true; quietly(() => begun.end(wire(told, values), failed)); } };
  const span = {
    set: (more: Wire) => void Object.assign(values, more),
    step(name: string, work: () => unknown) {
      const from = performance.now();
      const { kind, times = 1 } = name in told.fields ? meaning(told.fields[name]!) : {};
      return begun.step(name, () => settle(work, () => { if (kind === "ms") values[name] = ((values[name] as number) ?? 0) + Math.round(performance.now() - from) / times; }));
    },
    end: () => end(),
    fail: (is: unknown) => end({ is }),
    [Symbol.dispose ?? "dispose"]: () => end(),
  };
  return { span, end, within: <T>(work: () => T) => begun.within(work) };
}
const VERBS: Record<Told["is"], (told: Told) => object> = {
  event: (told) => ({ emit: once(told, "emit") }),
  span: (told) => ({
    start: (values: Wire = {}) => begin(told, values).span,
    run(...args: [Wire, (span: object) => unknown] | [(span: object) => unknown]) {
      const [values, work] = args.length === 2 ? args : [{}, args[0]];
      const { span, end, within } = begin(told, values);
      return within(() => settle(() => work(span), end));
    },
  }),
  gauge: (told) => ({ set: once(told, "measure") }),
  counter: (told) => ({ add: once(told, "measure") }),
  histogram: (told) => ({ record: once(told, "measure") }),
};
