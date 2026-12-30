import { type ActionJson, type ClockJson, type EntityJson, type MonitorJson } from "./definition.ts";
import { type ProjectJson } from "./manifest.ts";
import { type MeasureJson } from "./query.ts";
import { type BlockJson, type FactsJson, type TextJson } from "./screen.ts";
import { type Duration, type FilterJson } from "./signal.ts";
import { type KeptJson, type MeaningsJson, type WordsJson } from "./words.ts";

/**
 * What an app says of itself. An app that runs sends the first part, its events, each time it starts. `vigie apply` sends all
 * of it, and each `vigie apply` is a version one can go back to.
 */
type ById<T> = Readonly<Record<string, T>>;

/** An event, a span or a metric that the app sends by itself. Its id is the `operation` of what arrives. */
export type ToldJson = KeptJson & {
  is: "event" | "span" | "gauge" | "counter" | "histogram";
  id: string;
  fields: MeaningsJson;
  /** A page may send it too, with a key that anyone can read. */
  client?: true;
  /** The part of the app it was written in: `events("checkout", …)`. */
  about?: KeptJson & { id: string };
};
/** The body of `POST /v1/definitions`: what one process can say, as far as it has read its files. `around`: the values of its contexts, which every request, job and page of it carries. */
export type ToldByJson = { service: string; release?: string; definitions: readonly ToldJson[]; around?: MeaningsJson };

/**
 * Something that happens, by its `key`: "event:checkout.paid", "job:ShipParcel", "route:orders.pay",
 * "page:/orders/:id", "click:Pay now", "call:api.stripe.com", "flow:order", "address:https://shop.example", or all of a kind,
 * "all:requests". A message of an outbox is a job, by its topic. `only` narrows it by its fields: a button on one page, or one
 * with several names, which is `{ key: "all:clicks", only: { name: ["Pay now", "Payer"], page: "/checkout" } }`.
 */
export type WhichJson = { key: string; only?: FilterJson; /** Of an address: how Vigie asks for it. */ check?: CheckJson };
export type CheckJson = {
  every: Duration;
  /** What it must answer. Any 2xx or 3xx otherwise. */
  status?: number;
  /** A text that must be in its body. */
  body?: string;
  /** How long it may take. */
  within?: Duration;
  /** Days its certificate must still last. */
  certificate?: number;
};

export type AppStepJson = Omit<WordsJson, "good"> & {
  name: string;
  on: WhichJson;
  /** Which one it is about, when the step before did not cause this one by itself. Its refs are attributes: `task.payload.orderId`, `route.params.id`, `route.body.orderId`, or a field of the event. */
  id?: TextJson;
  where?: FilterJson;
  /** How long after the step before it. Past that, it is stuck. */
  within?: Duration;
  /** It is done without it. */
  optional?: true;
  /** At the same time as the step before it, not after it. */
  beside?: true;
  /** Any of these does it too. Each has its own id and its own fields. */
  or?: readonly { on: WhichJson; id?: TextJson; where?: FilterJson }[];
};
/** What ends a flow wherever it stands, and the word for it: "Cancelled". Nothing is waited for after that. */
export type AppEndJson = { on: WhichJson; as: string; id?: TextJson; where?: FilterJson };
/** Steps that follow one another, for each entity or for each visit. */
export type AppFlowJson = KeptJson & {
  notify?: readonly string[];
  /** What goes through the steps. An entity should reach the end, and one that does not is stuck. Of the visits, or of the people, many leave: how many reach each step. Left out: whatever its steps have in common. */
  follow?: { entity: string } | "visit" | "user";
  /** From the first step to the last. */
  within?: Duration;
  steps: readonly AppStepJson[];
  ends?: readonly AppEndJson[];
};

/** The second of two metrics that an alert reads as one. */
export type OtherOnJson = { on: WhichJson; measure: MeasureJson; where?: FilterJson };
/** What a number is compared with. */
export type ThanJson = "last hour" | "yesterday" | "last week" | "last release" | { others: FilterJson };
export type AlertJson = Omit<KeptJson, "good"> & {
  notify?: readonly string[];
  on: WhichJson;
  /** A field is named by its id in the event: `{ p95: "duration" }`. */
  measure: MeasureJson;
  where?: FilterJson;
  /** A / B or A - B, as in a question. `percent`: its limit is a percentage. */
  dividedBy?: OtherOnJson;
  percent?: true;
  minus?: OtherOnJson;
  by?: readonly string[];
  /** Measured inside each request or each run first, then the worst is kept: fifty statements in one request. */
  per?: "request" | "job";
  /** Always in the units Vigie keeps: milliseconds, euros, 0 to 100. "usual": its own last seven days. With `than`, how many percent more or less. `keep`: a percentage that must hold over the whole period, such as 99.5 over 30 days. */
  when: { above: number | "usual"; than?: ThanJson } | { below: number | "usual"; than?: ThanJson } | { keep: number };
  over: Duration;
  /** Says nothing before this many were measured. */
  atLeast?: number;
  /** Must hold this long before it speaks. */
  for?: Duration;
  /** Tells nobody between these hours. What still fires at the end of them is said then. */
  quiet?: MonitorJson["quiet"];
};

/** How one of them is shown, in lists and on its own page. */
type LooksJson = {
  /** What one is called. Its `label` is what they are called together. */
  title?: TextJson;
  columns?: FactsJson;
  /** Buttons, on its page. */
  actions?: readonly BlockJson[];
  show?: readonly BlockJson[];
};
type SaidJson = KeptJson & LooksJson & { notify?: readonly string[] };
export type EventJson = ToldJson & LooksJson & { notify?: readonly string[] };
/** Read by their name in what it logged, then in what it was given: `total`, then `task.payload.total` or `route.body.total`. A column or a title names one the same way. */
type CarriesJson = { fields?: MeaningsJson };
export type JobJson = SaidJson & CarriesJson & {
  /** How long a normal one takes, at most. */
  within?: Duration;
  /** When it must run. */
  clock?: ClockJson;
  /** False: a failure is expected. `after`: an issue once it failed this many times in a row. */
  problem?: false | { after: number };
};
export type RouteJson = SaidJson & CarriesJson & { within?: Duration };
export type ErrorJson = Omit<SaidJson, "title"> & { why?: TextJson; fix?: TextJson; problem?: false };
/** What is known of every log that carries a field. `fields`: by the path of each, `payment.amount`, and `ai.toolCalls[].ms` inside a list. */
export type LogJson = LooksJson & CarriesJson;
export type AppEntityJson = SaidJson & Pick<EntityJson, "ids" | "link" | "load"> & CarriesJson;
export type AppActionJson = Omit<KeptJson, "good"> & Pick<ActionJson, "needs" | "confirm" | "does"> & {
  /** The button gives some. The person is asked for the others. */
  input?: MeaningsJson;
  /** Those of `input` that may be left out. */
  optional?: readonly string[];
};

/** Everything one app defines, as data. What `vigie apply` sends, what is versioned and what is compared. */
export type AppJson = {
  format: 1;
  /** The events, spans and metrics that its definitions import, and how one is shown. */
  events: ById<EventJson>;
  /** The values of its contexts, which every request, job and page carries. */
  around: MeaningsJson;
  /** By the name each one has in the app. */
  jobs: ById<JobJson>;
  routes: ById<RouteJson>;
  /** By the class of the error, or its code. `card_*` stands for any ending. */
  errors: ById<ErrorJson>;
  /** By the field that a log carries, in the order they are written: the first title that is whole is the one shown. Left out before 2.4. */
  logs?: ById<LogJson>;
  entities: ById<AppEntityJson>;
  actions: ById<AppActionJson>;
  alerts: ById<AlertJson>;
  flows: ById<AppFlowJson>;
  /** Built-in screens somebody changed. */
  screens: ById<readonly BlockJson[]>;
  /** React components, bundled. */
  components: ById<{ script: string }>;
  /** What is written above a definition and above its fields, by section and name: "events/checkout.paid". A label or a description that the code gives for Vigie wins, and so does one written on the screen. */
  comments: ById<{ description?: string; fields?: ById<string> }>;
  project?: Omit<ProjectJson, "status">;
};
