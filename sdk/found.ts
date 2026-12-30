/** What Vigie sees by itself, by the name people know it by. To start a flow, to be one of its steps, or to watch: no call in the app. */
import { type Duration } from "./json/index.ts";
import { type Clicks, type Jobs, type Pages, type Routes } from "./names.ts";
import { type Schema } from "./schema.ts";
import { type Ref, type Refs } from "./ref.ts";
import { type Checked, type Method, type NameIn, type ParamsOf, type PayloadOf } from "./things.ts";

declare const of: unique symbol;
/** `It`: what one of these can say. `G`: what an alert can measure on it. */
export interface Found<Is extends string = string, It = any, G = any> { readonly found: Is; /** Its name, or the code that has it. Read when it is written down, never while your app starts. */ readonly name: unknown; readonly only?: object; readonly [of]?: [It, G] }
const found = <T>(is: string, name: unknown, where?: object): T => ({ found: is, name, ...(where && { only: where }) }) as T;

type Kinds = { text: string; choice: string; ms: number; count: number; measure: number };
type F<K extends keyof Kinds, V = Kinds[K]> = Schema<V> & { readonly "~vigie": { readonly kind: K } };
type Someone = { readonly user: Ref<string>; readonly visit: Ref<string> };

/** What is known of a visit: where it came from, and with what. */
export type CameFields = { from: F<"text">; campaign: F<"text">; source: F<"text">; medium: F<"text">; country: F<"text">; device: F<"choice", "phone" | "tablet" | "computer">; browser: F<"text">; system: F<"text">; language: F<"text"> };
export type PageFields = CameFields & { ttfb: F<"ms">; lcp: F<"ms">; inp: F<"ms">; cls: F<"measure">; hydration: F<"ms">; stayed: F<"ms">; page: F<"text">; service: F<"text">; release: F<"text"> };
/** A page of your app, by its address: `page("/orders/:id")`. With the time it took to show, to answer, to move. Never the value of `:id`: an address can hold a token or a name. */
export const page = <const P extends NameIn<Pages>>(address: P): Found<"page", Someone, PageFields> => found("page", address);

type Named = keyof Clicks | (string & {});
type Target = { /** `data-testid`, which stays when the words change. */ testId: string };
/** A button or a link, by the words a screen reader says: `click("Pay now")`. Several words when the app speaks several languages. */
export const click = (which: Named | readonly Named[] | Target, where?: { /** Only on this page. */ page?: NameIn<Pages> }): Found<"click", Someone & { readonly name: Ref<string> }, { name: F<"text">; page: F<"text">; service: F<"text">; release: F<"text"> }> =>
  typeof which === "object" && !Array.isArray(which) ? found("click", "", { ...which, ...where }) : found("click", which as string, where);

type RouteFields = { duration: F<"ms">; outcome: F<"choice", "succeeded" | "failed">; status: F<"text", number>; queries: F<"count">; service: F<"text">; release: F<"text">; user: F<"text"> };
/** A route of your backend, by its name or by its method: `route("orders.pay")`, `route([OrdersController, "pay"])`. */
export const route = <const R extends NameIn<Routes> | Method>(which: Checked<R>): Found<"route", { readonly params: Refs<unknown extends ParamsOf<R> ? any : ParamsOf<R>>; /** One field of what was sent to it. Nothing of it leaves but the field you name. */ readonly body: any; readonly user: Ref<string>; readonly status: Ref<number> }, RouteFields> => found("route", which);

type JobFields = { duration: F<"ms">; waited: F<"ms">; attempt: F<"count">; outcome: F<"choice", "succeeded" | "failed" | "skipped">; reason: F<"text">; code: F<"text">; service: F<"text">; release: F<"text"> };
/** A job of another app of yours or a message of an outbox, by its name: `job("order.paid")`. Or a method that handles one: `job([Reminders, "send"])`. Yours, here, is its class. */
export const job = <const J extends NameIn<Jobs> | Method>(which: Checked<J>): Found<"job", { readonly payload: Refs<unknown extends PayloadOf<J> ? any : PayloadOf<J>>; readonly id: Ref<string> }, JobFields> => found("job", which);
/** `sent`: its unit is known by whoever sends it, so a limit on it may have any. */
type Sent = Schema<number> & { readonly "~vigie": { readonly kind: "measure"; readonly sent: true } };
/** What a level or a counter was sent with is named as it is on the screen: `"@pool"`. */
export type MetricFields = { value: Sent; service: F<"text">; [attribute: `@${string}`]: F<"text"> };
/** A metric that is sent already, by its name: `metric("process.memory.usage")`. One of the runtime, of a library, of anything that speaks OpenTelemetry. Its amount is `value`: `max: "value", above: "410MiB"`. */
export const metric = (name: string): Found<"metric", never, MetricFields> => found("metric", name);
/** A call to somebody else: `call("api.stripe.com")`. */
export const call = (host: string): Found<"call", { readonly path: Ref<string>; readonly status: Ref<number> }, Omit<RouteFields, "user" | "queries"> & { operation: F<"text">; method: F<"text">; route: F<"text">; job: F<"text"> }> => found("call", host);

export type CheckOptions = {
  /** One minute, unless you say. */
  every?: Duration;
  /** What it must answer. Any 2xx or 3xx otherwise. */
  status?: number;
  /** A text that must be in its body. */
  body?: string;
  /** How long it may take: ten seconds, unless you say. */
  within?: Duration;
  /** Days its certificate must still last. */
  certificate?: number;
};
/** An address that Vigie asks for by itself, from outside: `address("https://shop.example/health")`. An alert on it needs nothing else: it tells you when two of the last three checks failed. */
export const address = (url: string, check: CheckOptions = {}): Found<"address", never, { outcome: F<"choice", "succeeded" | "failed">; duration: F<"ms">; status: F<"text", number> }> => ({ ...found<Found<"address">>("address", url), check: { every: "1m", ...check } }) as never;
