/** A length of time, as people write it: "30s", "15m", "48h", "7d". */
export type Duration = `${number}${"ms" | "s" | "m" | "h" | "d"}`;

type Described = { title?: string; /** Shown only to people who may see personal data. Others see an alias. */ personal?: true };
type Kept<K extends string, More = unknown> = { kind: K; attribute: string; /** Read when that one was not sent: the name it had before, or what the job was given. */ or?: readonly string[] } & Described & More;

/** One attribute the app sends, and what it means. */
export type FieldJson =
  | Kept<"text">
  /** Joins signals together: two signals that share an id can follow the same thing. */
  | Kept<"id">
  | Kept<"flag">
  | Kept<"time">
  /** Milliseconds in the data. */
  | Kept<"duration">
  | Kept<"number", { unit?: string }>
  | Kept<"money", { currency: string; /** It comes in several: they are never added up together. The one of each is in the attribute that ends in ".currency". */ currencies?: readonly string[] }>
  /** A level read now and then, such as memory in use. Adding two readings means nothing. */
  | Kept<"reading", { unit?: string }>
  | Kept<"choice", { values: readonly string[] }>
  /** Dropped when it arrives, so no question can ask for it. */
  | { kind: "secret"; attribute: string };

export type FieldKind = FieldJson["kind"];
export type FieldsJson = Readonly<Record<string, FieldJson>>;

/** What Vigie records by itself. Where each one is stored is the server's business. */
export type BuiltIn = "logs" | "requests" | "tasks" | "calls" | "statements" | "cacheCalls" | "modelCalls" | "metrics" | "checks";

type Plain = string | number | boolean;
type Limit = number | Duration | RefJson;
/** Filled in when it is read, from the thing the screen is about: `task.payload.orderId`. Only on the screen of one thing. */
export type RefJson = { ref: string };
export type MatchJson =
  | Plain
  | RefJson
  | readonly Plain[]
  | { not: Plain | readonly Plain[] }
  | { startsWith: string }
  | { contains: string }
  | { missing: boolean }
  | { above?: Limit; below?: Limit; atLeast?: Limit; atMost?: Limit };

/** By field name. Every field must match. The same object is a filter in code, in a page's address, in the API and for an agent. */
export type FilterJson = Readonly<Record<string, MatchJson>>;

/** What goes in a gap of the text. A value is always sent apart from the text, so it can never become SQL. */
export type HoleJson = { field: string } | { value: Plain | RefJson } | SelectionJson;
/** SQL cut at its gaps: `texts` has one more item than `holes`. No field can be called "$sql". */
export type SqlJson = { $sql: { texts: readonly string[]; holes: readonly HoleJson[] } };

/** Which events. `from` is a built-in, a signal or a flow, by name. Every item of `where` must hold. */
export type SelectionJson = { from: string; where?: readonly (FilterJson | SqlJson)[] };

/** A function of yours. It stays in your app and runs there. The rest of a definition is data. */
export type Code = { code: true };

export type SignalJson = SelectionJson & {
  fields: FieldsJson;
  title?: string;
  /** The field that says how many there are, where one row is not one of them: a counter. Null: a level, which is read and never counted. */
  counts?: string | null;
};

export type DeadlineJson = Duration | { by: string; default: Duration; is: Readonly<Record<string, Duration>> };
export type StepJson = {
  name: string;
  title?: string;
  on: SelectionJson;
  /** How long after the step before it. Past that, it is stuck. */
  within?: DeadlineJson;
  /** Only expected when the start matches. */
  when?: FilterJson;
  /** It may never come. Only one that failed keeps the thing from being done. */
  optional?: boolean;
  /** At the same time as the step before it, not after it. */
  beside?: boolean;
};
/** Things that should happen, in order, to whatever `by` names. */
export type FlowJson = { by: string; start: SelectionJson; steps: readonly StepJson[]; title?: string;
  /** When every step is a job. Each run is followed then, and its page says who holds it. `first` is the job that begins it. */
  jobs?: { entity: string; first: { name: string; title?: string; within?: Duration } };
};
