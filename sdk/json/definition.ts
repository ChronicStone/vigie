import { type BlockJson, type FactsJson, type TextJson } from "./screen.ts";
import { type AskJson, type QueryJson } from "./query.ts";
import { type Code, type Duration, type FieldsJson, type SelectionJson } from "./signal.ts";

/** What a person, a token or an agent may do in a project. The server's own list must be this one: `server/contract` does not compile otherwise. */
export type Permission =
  | "telemetry:read" | "telemetry:share" | "ask:use" | "personal-data:read" | "sql:run" | "app-data:read" | "app-data:sql"
  | "issues:write" | "alerts:write" | "incidents:write" | "dashboards:write" | "releases:write" | "tasks:act"
  | "project:manage" | "channels:manage" | "status-page:manage" | "project-access:manage" | "keys:manage" | "telemetry:send";

export type Look = "number" | "meter" | "bars" | "pie" | "table" | "lines" | "area" | "heatmap" | "events" | "cards";
export type PanelJson = { ask: QueryJson; as?: Look; title?: string; note?: string; /** Twelfths of the width. */ span?: number; /** At the end of each row. */ each?: readonly BlockJson[] };
export type PeriodJson = "15m" | "1h" | "6h" | "24h" | "7d" | "30d";
export type DashboardJson = { show: readonly BlockJson[]; title?: string; group?: string; period?: PeriodJson; needs?: Permission };

export type ConditionJson =
  | { above: number; within: Duration; /** Stays quiet until this many events were measured. */ atLeast?: number }
  | { below: number; within: Duration; atLeast?: number }
  /** Far above its own last seven days. */
  | { unusual: "a little" | "clearly" | "very"; within: Duration }
  /** A percentage to keep over a period. */
  | { keep: number; over: Duration };
export type MonitorJson = {
  /** With `by`, each group is watched on its own. */
  watch: AskJson;
  when: ConditionJson;
  /** Must hold this long first. */
  for?: Duration;
  notify?: readonly string[];
  quiet?: { from: string; to: string; timezone?: string };
  title?: string;
  say?: string;
};

/** When something runs. A time without a timezone is UTC. */
export type ClockJson = { every: Duration } | { at: string; timezone?: string; /** Every day, when left out. */ on?: readonly Weekday[]; /** Once a month, on this day, or on the last one of a shorter month. */ monthDay?: number };
export type Weekday = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type ScheduleJson = {
  /** What one run leaves behind. */
  runs: SelectionJson;
  clock: ClockJson;
  /** How long after its time a run may start before somebody is told. */
  late: Duration;
  notify?: readonly string[];
  title?: string;
};

export type ActionJson = {
  /** Called in the app that holds the code, or at an address, with the input as its body. */
  does: { post: string } | Code;
  needs: Permission;
  /** What it works on. The screen fills it in. */
  with?: FieldsJson;
  /** What the person fills in. */
  ask?: FieldsJson;
  /** Those that may be left out. */
  optional?: readonly string[];
  confirm?: string;
  title?: string;
};

export type ProbeJson = { url: string; every: Duration; title?: string; expect?: { status?: number; body?: string; within?: Duration; /** Days its certificate must still last. */ certificate?: number } };

/** What is known of a job, a route or an error, by its name in the app. */
export type KnownJson = {
  owner?: string;
  notify?: readonly string[];
  /** False: expected, never an issue. `after`: an issue once it failed this many times in a row. */
  problem?: false | { after: number };
  /** How long a normal one takes, at most. */
  within?: Duration;
  says?: TextJson;
  columns?: FactsJson;
  /** Errors only: why it happens, and what to do. */
  why?: TextJson;
  fix?: TextJson;
  show?: readonly BlockJson[];
};
export type IdJson = string | { in: string; as?: string; /** Only on what also says all of this: `{ "subject.type": "order" }`. */ when?: Readonly<Record<string, string>> };
/** What the app is about: an order, a customer. Without `load`, its facts are the last values that were sent. */
export type EntityJson = {
  /** The attributes that hold its id, or that hold it inside a longer value: `{ in: "task.key", as: "order:*" }`. */
  ids: readonly IdJson[];
  title?: string;
  name?: TextJson;
  facts?: FactsJson;
  /** Fields of the row that say who somebody is. */
  personal?: readonly string[];
  link?: TextJson;
  load?: Code;
  show?: readonly BlockJson[];
};
export type ChannelJson = { slack: string } | { email: string } | { webhook: string };
