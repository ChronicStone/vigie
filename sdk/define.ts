/** What Vigie should know of the app that runs: how each kind is shown, what a person may do, what is worth an alert. In the backend. */
import { type Amounts, type Of, type Said as Mine } from "./events.ts";
import { type Duration, type IdJson, type Permission, type Weekday } from "./json/index.ts";
import { shared } from "./runtime.ts";
import { type InputOf, type Fields, type OutputOf, type Schema } from "./schema.ts";
import { type Jobs as AppJobs, type Routes as AppRoutes } from "./names.ts";
import { type Ref, type Refs, type Said, type Told } from "./ref.ts";
import { type CameFields, type Found, type PageFields } from "./found.ts";
import { type BlockOf as Parts } from "./screens.ts";
import { type Kept as Shared, type Kind, type Words } from "./words.ts";
import { type Checked, type ErrorClass, type InstanceOf, type JobClass, type Method, type NameIn, type ParamsOf, type PayloadOf, type RowOf } from "./things.ts";

type Flat<T> = { [K in keyof T]: T[K] } & {};
type IsAny<T> = 0 extends 1 & T ? true : false;

// ── What a line or a page can speak of ───────────────────────────────────────────────────────────────────────────────

/** Of anything that happened. */
type Always = { readonly user: Ref<string>; readonly trace: Ref<string>; readonly service: Ref<string>; readonly release: Ref<string>; readonly duration: Ref<number>; readonly outcome: Ref<string> };
type Shown<F> = { readonly [K in keyof F]-?: Ref<NonNullable<InputOf<F[K]>>> };
export type EventIt<F> = Flat<Omit<Always, keyof F> & Shown<F>>;
export type JobIt<P, F = {}> = Flat<Omit<Always & { /** What it was given. Only what is named here leaves your app. */ readonly payload: Refs<unknown extends P ? any : P>; readonly id: Ref<string>; /** The id of what it is about, when it was sent with one, as an outbox does: an order, an invoice. */ readonly subject: Ref<string>; /** What makes it one job and no other. */ readonly key: Ref<string>; readonly attempt: Ref<number>; readonly waited: Ref<number>; readonly reason: Ref<string> }, keyof F> & Shown<F>>;
export type RouteIt<P, F = {}> = Flat<Omit<Always & { readonly params: Refs<unknown extends P ? any : P>; readonly method: Ref<string>; readonly path: Ref<string>; readonly status: Ref<number> }, keyof F> & Shown<F>>;
export type ErrorIt<E> = { readonly error: Refs<Omit<E, "stack" | "cause">>; readonly user: Ref<string>; readonly trace: Ref<string>; readonly service: Ref<string>; readonly release: Ref<string> };

export type Block = Made | readonly Block[];
/** One part of a page: a card, a button, a link. */
export interface Made { readonly vigie: "block"; readonly block: string }
type Value = Said | Ref<any>;
/** All that Vigie shows there by itself, in order. `page.steps` is one of them. */
export type Page<N extends string = string> = Iterable<Block> & { readonly [K in N]: Block };

export type Looks<It, S extends keyof Parts> = {
  /** What one of these is called, in every list. The `label` is what they are called together: ({ order }) => `Payment of ${order}`. */
  title?: string | ((it: It) => Said);
  /** What to see of one at a glance, by the word people use for it. */
  columns?: (it: It) => Readonly<Record<string, Value>>;
  /** Buttons on its page: `[refund.button({ order })]`. */
  actions?: (it: It) => readonly Made[];
  /** Its whole page, when columns and buttons are not enough: `(page, it) => [order.card(it.order), ...page]`. */
  show?: (page: Page<Parts[S]>, it: It) => readonly Block[];
};
type Kept = Shared & { /** Who is told: names of channels. */ notify?: string | readonly string[] };
type Lasts = { /** How long a normal one takes, at most. */ within?: Duration };
type Clock = { /** When it must run: at most this long between two runs. */ every?: Duration; /** Or a time of day, "03:00", in UTC unless `timezone` says whose. */ at?: string; timezone?: string; /** On these days only. */ days?: readonly Weekday[]; /** Once a month instead, on this day, 1 to 31, or on the last one of a shorter month. */ monthDay?: number };
/** What an alert or a column may use of it. Each is read by its name in what it logged, then in what it was given: only what is named here leaves your app. */
type Carries<F> = { fields?: F };

export interface Definition<Is extends string = string> { readonly vigie: Is; /** Its id, or the code it is about. */ readonly id: unknown; readonly options: object }
declare const of: unique symbol;
/** A job or a route with its fields: an alert can be on it. */
export interface Known<Is extends string, F> extends Definition<Is> { readonly [of]?: F }
/** Writes it down, and does nothing else: a mistake here must not stop the app that imports it. What is written down is live. */
export function define<T>(vigie: string, id: unknown, options: object = {}, more: object = {}): T {
  const definition = { vigie, id, options, ...more };
  const { defined, note } = shared();
  defined.push(definition);
  note?.(definition, new Error().stack ?? "");
  return definition as T;
}

/** How one of your events is shown. */
export const defineEvent = <F>(which: Mine<F>, options: Looks<EventIt<F>, "log"> & Kept): Definition<"event"> => define("event", which, options);
export const defineJob = <const J extends JobClass | Method | NameIn<AppJobs>, const F extends Fields = {}>(which: Checked<J>, options: Carries<F> & Looks<JobIt<PayloadOf<J>, F>, "run"> & Kept & Lasts & Clock & { /** False: a failure is expected. `{ after: 3 }`: only once it failed three times in a row. */ issue?: false | { after: number } }): Known<"job", F> => define("job", which, options);
export const defineRoute = <const R extends NameIn<AppRoutes> | Method, const F extends Fields = {}>(which: Checked<R>, options: Carries<F> & Looks<RouteIt<ParamsOf<R>, F>, "request"> & Kept & Lasts): Known<"route", F> => define("route", which, options);
/** By its class, or by its code when it comes from somebody else. */
export const defineError = <const E extends ErrorClass | string>(which: E, options: Omit<Looks<ErrorIt<InstanceOf<E>>, "issue">, "title"> & Kept & { /** Why it happens, for a person who has never seen it. */ why?: string | ((it: ErrorIt<InstanceOf<E>>) => Said); /** What to do about it. */ fix?: string | ((it: ErrorIt<InstanceOf<E>>) => Said); /** False: it is expected, and never makes an issue. */ issue?: false }): Definition<"error"> => define("error", which, options);

// ── Entities: what your app is about ───────────────────────────────────────────────────────────────────────────────────────────

export type Asker = { id: string; name: string };
export interface Entity<Row = unknown> extends Definition<"entity"> { /** Its card, on the page of something else. */ card(id: string | Ref<any>): Made; readonly [of]?: Row }
/** An order, a customer, a parcel. Everything that carries its id is on its page: `orderId`, `order_id` or `order.id` for "order". */
export const defineEntity = <const T = {}, Row = IsAny<RowOf<T>> extends true ? any : RowOf<T>>(id: string, options: { /** What describes it: a table, a model, a schema. */ of?: T; /** Where its id is met, unless its names are the usual ones. One inside a longer text: `{ in: "task.key", as: "FR-*" }`. One that is of this kind only when something else says so: `{ in: "subject.id", when: { "subject.type": "order" } }`. */ ids?: readonly IdJson[]; /** What its values are: their unit, who may see them. */ fields?: { readonly [K in keyof NoInfer<Row>]?: Schema<any, any> }; link?: (it: Refs<Told<Row>>) => Said; /** Reads one. Runs in your app, never in Vigie. */ load?: (id: string, asker: Asker) => unknown } & Looks<Refs<Row>, "entity"> & Kept): Entity<Row> =>
  define("entity", id, options, { card: (of: unknown) => ({ vigie: "block", block: "card", entity: id, of }) });

// ── What a person may do ─────────────────────────────────────────────────────────────────────────────────────────────

export type { Permission };
type Pressed<F> = { readonly [K in keyof F]: OutputOf<F[K]> };
export interface Action<F = Fields> extends Definition<"action"> {
  /** The button, for one of them. What you leave out is asked to the person who presses it. */
  button(...values: {} extends F ? [] : [values?: { readonly [K in keyof F]?: InputOf<F[K]> | Ref<NonNullable<InputOf<F[K]>>> }]): Made;
}
export type ActionOptions<F> = Omit<Shared, "good"> & {
  /** What it needs. The button gives some, and the person is asked for the others. */
  input?: F;
  /** Who may press it. Not optional: one that forgot it does not compile. */
  permission: Permission;
  /** What will happen, said before it does. */
  confirm?: string;
  /** Runs in your app, with what was given, checked by your schemas. What it gives back is said to the person. */
  handler: (press: { input: Pressed<F>; actor: Asker; environment: string }) => string | void | Promise<string | void>;
};
export const defineAction = <const F extends Fields = {}>(id: string, options: ActionOptions<F>): Action<F> => define("action", id, options, { button: (values = {}) => ({ vigie: "block", block: "button", action: id, input: options.input ?? {}, values }) });

// ── Alerts ───────────────────────────────────────────────────────────────────────────────────────────────────────────

type F<K extends Kind, V> = Schema<V> & { readonly "~vigie": { readonly kind: K } };
type Ended = { outcome: F<"choice", "succeeded" | "failed" | "skipped"> };
type Timed = Ended & { duration: F<"ms", number> };
type JobFields = Timed & { waited: F<"ms", number>; attempt: F<"count", number>; reason: F<"text", string>; /** The short word it ended with: why it waits, or why it refused. */ code: F<"text", string>; job: F<"text", string>; service: F<"text", string>; release: F<"text", string> };
type RouteFields = Timed & { status: F<"text", number>; method: F<"text", string>; route: F<"text", string>; service: F<"text", string>; release: F<"text", string>; queries: F<"count", number> };
/** What Vigie records by itself. */
type Recorded = {
  requests: RouteFields; jobs: JobFields; pages: PageFields;
  /** One for each visit to a site. */
  visits: CameFields & { pages: F<"count", number>; stayed: F<"ms", number>; onePage: F<"flag", boolean>; signedIn: F<"flag", boolean>; error: F<"flag", boolean>; arrived: F<"text", string>; service: F<"text", string>; release: F<"text", string>; user: F<"text", string> };
  calls: Timed & { /** The name that the app gives it, or its address. */ provider: F<"text", string>; host: F<"text", string>; /** What was asked of it: the name its client gives, or the path without its ids. */ operation: F<"text", string>; method: F<"text", string>; status: F<"text", number>; route: F<"text", string>; job: F<"text", string> };
  queries: Timed & { text: F<"text", string>; route: F<"text", string>; job: F<"text", string> };
  logs: { level: F<"choice", "debug" | "info" | "warn" | "error" | "fatal">; message: F<"text", string>; service: F<"text", string>; error: F<"text", string> };
  models: Timed & { provider: F<"text", string>; model: F<"text", string>; agent: F<"text", string>; read: F<"count", number>; written: F<"count", number>; cost: F<"money", number> };
};
type Everywhere = { service: F<"text", string>; release: F<"text", string>; user: F<"text", string> };
export type Subject = Mine<any> | Known<"job" | "route", any> | JobClass | keyof Recorded | Found | Flow;
export type FieldsOf<S> =
  S extends keyof Recorded ? Recorded[S]
  : S extends Found<any, any, infer G> ? G
  : S extends Flow<infer N> ? { /** Where each one stands now. */ state: F<"choice", "running" | "stuck" | "failed" | "done" | "ended">; /** Those that became so in `over`, whenever they began. */ transition: F<"choice", "stuck">; /** What failed, or the word that ended it. */ why: F<"text", string>; step: F<"choice", N>; reached: F<"choice", N>; waited: F<"ms", number>; duration: F<"ms", number>; service: F<"text", string>; release: F<"text", string> }
  : S extends { run: unknown; start: unknown } & Mine<infer G> ? Flat<Everywhere & G & Timed>
  : S extends Mine<infer G> ? Flat<Everywhere & G>
  : S extends Known<"job", infer G> ? Flat<JobFields & G>
  : S extends Known<"route", infer G> ? Flat<RouteFields & G>
  : JobFields;

type KindIn<G, K extends keyof G> = G[K] extends { readonly "~vigie": { readonly kind: infer Is } } ? Is : "text";
type Word<G> = keyof { [K in keyof G as K extends Amounts<G> ? never : K & string]: 1 };
type Adds<G> = Of<G, "money" | "ms" | "bytes" | "count">;
type Match<G, K extends keyof G, V = InputOf<G[K]> & {}> = K extends Amounts<G> ? { above?: Limit<G, K>; below?: Limit<G, K> } : V | readonly V[] | { not: V | readonly V[] } | (V extends number ? { above?: number; below?: number } : string extends V ? { contains: string } | { startsWith: string } : never);
export type Where<G> = { readonly [K in keyof G]?: Match<G, K> };
type Size = `${number}${"B" | "kB" | "MB" | "GB" | "KiB" | "MiB" | "GiB"}`;
type Limit<G, K extends keyof G> = { _: G[K] extends { readonly "~vigie": { readonly sent: true } } ? number | Duration | Size | `${number}%` : KindIn<G, K> extends "bytes" ? number | Size : KindIn<G, K> extends "ms" ? number | Duration : KindIn<G, K> extends "percent" ? number | `${number}%` : number }["_"];

type Num<G> = { _: [Amounts<G>] extends [never] ? "Nothing here can be measured: it has no amount and no duration." : Amounts<G> }["_"];
/** Exactly one of these. Without any, they are counted, or with `keep`, those that succeeded are. */
type Measures<G> = { p50?: Num<G>; p75?: Num<G>; p95?: Num<G>; p99?: Num<G>; avg?: Num<G>; min?: Num<G>; max?: Num<G>; sum?: Adds<G>; /** How many different ones: customers, orders. */ unique?: Word<G>; /** The percentage that matches: `{ result: "refused" }`. */ share?: Where<G> };
type AnyLimit = number | Duration | Size | `${number}%` | "usual";
export type AlertOptions<G> = Measures<G> & {
  /** Only those: `{ method: "card" }`. */
  where?: Where<G>;
  /** A metric from two others, this one divided by that one: `{ on: orders.refunded, dividedBy: { on: orders.paid }, above: "5%" }`. */
  dividedBy?: { on: Subject; where?: object } & { readonly [K in MeasureName]?: unknown };
  /** Or this one less that one: what came in less what went back. Both in one unit. */
  minus?: { on: Subject; where?: object } & { readonly [K in MeasureName]?: unknown };
  /** One alert that lists each: `by: "method"`. */
  by?: Word<G> | readonly Word<G>[];
  /** Of a job: how long the oldest one waits, or how many do. */
  waiting?: "oldest" | "count";
  /** One limit. A number, "2s", "25%", "410MiB", or "usual": its own last seven days. With `than`, how much more: "15%". */
  above?: AnyLimit;
  below?: AnyLimit;
  /** What it is compared with: the time before, the version before, or others of the same. */
  than?: "last hour" | "yesterday" | "last week" | "last release" | Where<G>;
  /** A percentage that must hold over the whole period: `keep: 99.5, over: "30d"`. It is of those that succeeded, unless `share` says which. */
  keep?: number | `${number}%`;
  /** Measured inside each request, or each run of a job, and the worst one counts: `{ on: "queries", per: "request", above: 50 }`. */
  per?: "request" | "job";
  /** Measured over the last: "5m" unless you say, and "30d" with `keep`. */
  over?: Duration;
  /** Says nothing before this many were measured. */
  atLeast?: number;
  /** It must hold this long before it speaks. */
  for?: Duration;
  /** Tells nobody between these hours: `{ from: "22:00", to: "07:00", timezone: "Europe/Paris" }`. What still fires at the end of them is said then. */
  quiet?: { from: string; to: string; timezone?: string };
} & Omit<Kept, "good">;
type MeasureName = keyof Measures<unknown>;
type Asked<O> = Extract<keyof O, MeasureName>;
type IsUnion<T, U = T> = [T] extends [never] ? false : T extends unknown ? ([U] extends [T] ? false : true) : never;
type Limited<G, O> = { _: "usual" | (
  O extends { than: unknown } ? `${number}%`
  : O extends { waiting: "oldest" } ? number | Duration
  : O extends { dividedBy: unknown } ? number | `${number}%` | Duration
  : [Asked<O>] extends [never] ? number
  : Asked<O> extends "share" ? `${number}%`
  : Asked<O> extends "unique" ? number
  : O[Asked<O>] extends keyof G ? Limit<G, O[Asked<O>]> : never) }["_"];
/** The second of two metrics, held to what it is on as the first one is. */
type Half<D> = D extends { on: infer S extends Subject } ? HalfOf<FieldsOf<S>, D> : { on: Subject };
type HalfOf<G, D> = { [K in keyof D]: K extends "on" ? unknown
  : K extends "where" ? OnlyKnown<G, D[K]> & Where<G>
  : K extends MeasureName ? (IsUnion<Asked<D>> extends true ? "A metric has one measure." : Measures<G>[K])
  : `The second metric has \`on\`, \`where\` and its measure, and no "${K & string}".` };
type OnlyKnown<G, W> = { readonly [K in keyof W]: K extends keyof G ? W[K] : `There is no "${K & string}" here.` };
/** What the halves of the sentence have to agree on, said at the word that is wrong. */
type Jobs = "jobs" | Found<"job"> | Known<"job", any> | JobClass;
type Sentence<S, O, G = FieldsOf<S>> = MeasureName extends keyof O ? O : {
  [K in keyof O]: K extends "on" ? unknown
    : K extends "waiting" ? (S extends Jobs ? ([Extract<keyof O, MeasureName | "where" | "per" | "keep" | "dividedBy" | "minus">] extends [never] ? O[K] : "`waiting` is what is measured: leave out the other measure, `where` and `per`.") : "Only a job waits.")
    : K extends "by" ? (O extends { waiting: unknown } ? "job" | "service" | readonly ("job" | "service")[] : O[K])
    : K extends "keep" ? (O extends { above: unknown } | { below: unknown } ? "An alert has one limit: `keep`, `above` or `below`." : O[K])
    : K extends "below" ? (O extends { above: unknown } ? "An alert has one limit: `above` or `below`." : Limited<G, O>)
    : K extends "above" ? Limited<G, O>
    : K extends "where" ? OnlyKnown<G, O[K]>
    : K extends "dividedBy" | "minus" ? (O extends { dividedBy: unknown; minus: unknown } ? "Divided or less, not both." : Half<O[K]>)
    : K extends MeasureName ? (IsUnion<Asked<O>> extends true ? "An alert has one measure." : O[K])
    : K extends keyof AlertOptions<G> ? O[K] : `An alert has no "${K & string}".`;
};
/** A limit, or a percentage to keep of something that ends well or not. An address says by itself when it does not answer as it should. */
type Limits<S, O, G = FieldsOf<S>> =
  O extends { keep: unknown } ? (O extends { share: unknown } ? unknown : G extends { outcome: unknown } ? unknown : { share: Where<G> })
  : O extends { above: unknown } | { below: unknown } ? unknown
  : S extends Found<"address"> ? unknown : { above: Limited<G, O> };
/**
 * Tells people when a number is not what it should be. It reads as a sentence:
 *
 *     defineAlert("payments-slow", { on: checkout.charge, where: { method: "card" }, p95: "duration", above: "2s", over: "10m" })
 */
export const defineAlert = <const S extends Subject, const O extends AlertOptions<FieldsOf<S>>>(id: string, options: { /** What it watches. */ on: S } & Sentence<S, O> & Limits<S, O>): Definition<"alert"> => define("alert", id, options);

// ── What should happen in order, from what Vigie sees ────────────────────────────────────────────────────────────────

/** What happens: what Vigie sees by itself, a job or a route, also by its name in `vigie.ts`, or an event that only your app can say. */
export type Happens = Found<"page" | "click" | "route" | "job" | "call" | "address"> | Known<"job" | "route", any> | JobClass | (Mine<any> & ({ emit: unknown } | { run: unknown }));
type ItOf<X> = X extends Found<any, infer It> ? It : X extends Mine<infer G> ? EventIt<G> : X extends Known<"job", infer G> ? JobIt<any, G> : X extends Known<"route", infer G> ? RouteIt<any, G> : X extends JobClass ? JobIt<PayloadOf<X>> : never;
type EachOf<X> = X extends readonly unknown[] ? X[number] : X;
type Step<X, One = EachOf<X>> = Omit<Words, "good"> & {
  /** What does it. Several, when any of them does: the first that happens. */
  on: X;
  /** Which one, when the step before did not cause this one by itself: `({ payload }) => payload.orderId`. */
  id?: (it: ItOf<One>) => Said;
  /** Only those: `{ method: "card" }`. A run that failed, waits, or will be tried again never does a step. */
  where?: Where<FieldsOf<One>>;
  /** How long after the step before it. Past that, it is stuck. */
  within?: Duration;
  /** It is done without it. */
  optional?: true;
  /** At the same time as the step before it, not after it. */
  beside?: true;
};
/** Bare when there is nothing to add. */
type Steps<S> = { readonly [K in keyof S]: S[K] extends readonly unknown[] ? Step<S[K]> : S[K] | Step<S[K]> };
type EachHappens = Readonly<Record<string, Happens | readonly [Happens, ...Happens[]]>>;
type End<X> = {
  on: X;
  /** The word for it, on the screen: "Cancelled". */
  as: string;
  /** Which one, as a step says it. */
  id?: (it: ItOf<X>) => Said;
  where?: Where<FieldsOf<X>>;
};
type Ends<E> = { readonly [K in keyof E]: End<E[K]> };

declare const names: unique symbol;
export interface Flow<N extends string = string> extends Definition<"flow"> { readonly [names]?: N }
/**
 * Steps that follow one another. Each order should come to the end, and one that stops on the way is stuck: a line you can
 * open. Of the visits many leave, and what counts is how many reach each step: `follow: "visit"`. A step that the one before
 * it caused, such as a job that a route put in a queue, is found without an id.
 * What `ends` it may happen at any step: nothing more is waited for, and it is neither done nor stuck.
 */
export const defineFlow = <const S extends EachHappens, const E extends readonly Happens[] = readonly []>(id: string, options: { steps: Steps<S>; ends?: Ends<E>; /** What goes through the steps: an entity, whose page then shows where it stands. Or a visit, or a "user" when it takes days. */ follow?: Entity<any> | "visit" | "user"; /** From the first step to the last. */ within?: Duration } & Kept): Flow<keyof S & string> => define("flow", id, options);

// ── Screens, and what is true once ───────────────────────────────────────────────────────────────────────────────────

export type ScreenName = Exclude<keyof Parts, "entity">;
/** Changes a screen of Vigie for everybody: `defineScreen("sidebar", (menu) => [menu.home, { Shop: [order] }, ...menu])`. */
export const defineScreen = <const S extends ScreenName>(which: S, show: (page: Page<Parts[S]>, it: EventIt<{}> & Refs<any>) => readonly (Block | Definition | { readonly [group: string]: readonly Definition[] })[]): Definition<"screen"> => define("screen", which, { show });
export const link = (label: string, to: Said): Made => ({ vigie: "block", block: "link", label, to }) as Made;
type ComponentType<P> = (props: P, ...rest: never) => unknown;
/** Your own React component, in a frame that sees its props and nothing else. */
export const component = <C extends ComponentType<never>>(load: () => Promise<{ default: C }>, props: { [K in keyof Parameters<C>[0]]: Parameters<C>[0][K] | Ref<Parameters<C>[0][K]> }): Made => {
  const block = { vigie: "block", block: "component", load, props } as unknown as Made;
  // Its file is found from the one that names it.
  shared().note?.(block, new Error().stack ?? "");
  return block;
};
/** What is true once for the project: words for hosts, what to hide, where alerts go, where the app answers. */
export const defineProject = (id: string, options: { names?: Readonly<Record<string, string>>; redact?: { attributes?: readonly string[]; paths?: readonly string[]; patterns?: readonly RegExp[] }; notify?: Readonly<Record<string, { slack: string } | { webhook: string } | { email: string | readonly string[] }>>; app?: Readonly<Record<string, string>> }): Definition<"project"> => define("project", id, options);
