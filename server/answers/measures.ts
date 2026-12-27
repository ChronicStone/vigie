import { ownNames } from "../lib/own-names.ts";
import { type AskJson, type BuiltIn, type FieldJson, type FilterJson, type ManifestJson } from "../../sdk/json/index.ts";
import { named, type Recorded } from "../query/vocabulary.ts";
import { metricWords } from "./metric-words.ts";
import { NOT_FAILED } from "./tries.ts";

/** What each measure of Explore is about: the shape of its icon. */
export type About = "service" | "queue" | "alert" | "provider" | "database" | "chart" | "steps" | "agent";
type Vocabulary = Pick<ManifestJson, "signals" | "flows">;
/** One thing that can be drawn over time, by a name that an address can hold. */
export type MeasureOf = {
  id: string;
  title: string;
  /** What it is counted in, said at the end of its row in the menu. */
  group: string;
  about: About;
  ask: Pick<AskJson, "from" | "measure" | "dividedBy" | "percent" | "minus"> & { where?: readonly FilterJson[] };
  /** It counts what went wrong. */
  trouble?: true;
  /** What its numbers mean. Nothing: they are counted. */
  means: { kind?: "duration" | "number" | "money" | "reading"; unit?: string; currency?: string };
  /** It adds up, so it is read as so many a minute. */
  adds: boolean;
};
/** What it can be split by, or narrowed to: one field, or two that are read as one, such as "GET /cart". */
export type Part = { id: string; label: string; fields: readonly string[]; /** Its values say who someone is. */ personal?: true; /** It holds several values: one can be looked for in it, and none splits it. */ holds?: true };

const DURATION = { kind: "duration" } as const;
const PERCENT = { kind: "number", unit: "%" } as const;
const REFUSED = { status: { atLeast: 500 } } satisfies FilterJson;
const FAILED = { outcome: "failed" } satisfies FilterJson;
/** A try that is put back, or that somebody stopped, is not a job that failed: `GAVE_UP` of the pages says the same. */
const ENDED = { type: { not: NOT_FAILED } } satisfies FilterJson;
export const GAVE_UP_JOBS = { ...FAILED, ...ENDED } satisfies FilterJson;

export const one = (id: string, title: string, group: string, about: About, ask: MeasureOf["ask"], more: Partial<Pick<MeasureOf, "means" | "adds" | "trouble">> = {}): MeasureOf => ({ id, title, group, about, ask, means: {}, adds: ask.measure === "count", ...more });

/** What Vigie records by itself, whatever the app is. Visits are named as an app names its own things. */
type Always = BuiltIn | "all:visits";
const ALWAYS: Partial<Record<Always, readonly MeasureOf[]>> = {
  requests: [
    one("requests", "Requests", "Requests", "service", { from: "requests", measure: "count" }),
    one("requests.p95", "Slowest 5%", "Requests", "service", { from: "requests", measure: { p95: "duration" } }, { means: DURATION }),
    one("requests.p50", "Median time", "Requests", "service", { from: "requests", measure: { p50: "duration" } }, { means: DURATION }),
    one("requests.failed", "Failed requests", "Requests", "alert", { from: "requests", measure: "count", where: [REFUSED] }, { trouble: true }),
    one("requests.failing", "Share of requests that fail", "Requests", "alert", { from: "requests", measure: { share: REFUSED } }, { means: PERCENT, trouble: true }),
    one("requests.queries", "Queries in a request", "Requests", "database", { from: "requests", measure: { avg: "queries" } }, { means: { kind: "number" } }),
  ],
  tasks: [
    one("jobs", "Jobs finished", "Jobs", "queue", { from: "tasks", measure: "count", where: [{ outcome: { not: "failed" } }] }),
    one("jobs.waited", "Wait of jobs", "Jobs", "queue", { from: "tasks", measure: { p95: "waited" } }, { means: DURATION }),
    one("jobs.p95", "Time of jobs, slowest 5%", "Jobs", "queue", { from: "tasks", measure: { p95: "duration" } }, { means: DURATION }),
    one("jobs.failed", "Failed jobs", "Jobs", "alert", { from: "tasks", measure: "count", where: [GAVE_UP_JOBS] }, { trouble: true }),
    one("jobs.failing", "Share of jobs that fail", "Jobs", "alert", { from: "tasks", measure: { share: FAILED }, where: [ENDED] }, { means: PERCENT, trouble: true }),
  ],
  calls: [
    one("calls", "Provider calls", "Providers", "provider", { from: "calls", measure: "count" }),
    one("calls.p95", "Time of providers, slowest 5%", "Providers", "provider", { from: "calls", measure: { p95: "duration" } }, { means: DURATION }),
    one("calls.failed", "Failed provider calls", "Providers", "alert", { from: "calls", measure: "count", where: [FAILED] }, { trouble: true }),
  ],
  statements: [
    one("queries", "Queries", "Database", "database", { from: "statements", measure: "count" }),
    one("queries.p95", "Time of queries, slowest 5%", "Database", "database", { from: "statements", measure: { p95: "duration" } }, { means: DURATION }),
  ],
  modelCalls: [
    one("models", "Model calls", "Models", "agent", { from: "modelCalls", measure: "count" }),
    one("models.cost", "Cost of models", "Models", "chart", { from: "modelCalls", measure: { sum: "cost" } }, { means: { kind: "money", currency: "USD" }, adds: true }),
    one("models.p95", "Time of models, slowest 5%", "Models", "agent", { from: "modelCalls", measure: { p95: "duration" } }, { means: DURATION }),
  ],
  "all:visits": [
    one("visits", "Visits", "Web", "chart", { from: "all:visits", measure: "count" }),
    one("visits.views", "Views", "Web", "chart", { from: "all:pages", measure: "count" }),
    one("visits.signedIn", "Signed in", "Web", "chart", { from: "all:visits", measure: { share: { signedIn: true } } }, { means: PERCENT }),
    one("visits.onePage", "One page only", "Web", "chart", { from: "all:visits", measure: { share: { onePage: true } } }, { means: PERCENT }),
    one("visits.time", "Time there", "Web", "chart", { from: "all:visits", measure: { p50: "stayed" } }, { means: DURATION }),
    one("visits.failing", "Share of visits that met an error", "Web", "alert", { from: "all:visits", measure: { share: { error: true } } }, { means: PERCENT, trouble: true }),
  ],
  logs: [
    one("logs", "Log lines", "Logs", "chart", { from: "logs", measure: "count" }),
    one("logs.errors", "Errors", "Logs", "alert", { from: "logs", measure: "count", where: [{ level: ["error", "fatal"] }] }, { trouble: true }),
  ],
};
export const RECORDED = Object.keys(ALWAYS) as Always[];

const words = (name: string) => name.replace(/^[a-z]+:/, "").split("/").at(-1)!.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[-_.:\s]+/g, " ").trim().toLowerCase();
const sentence = (name: string) => words(name).replace(/^./, (letter) => letter.toUpperCase());

/** What the project defined: how many of each thing that happens, and what its amounts add up to. */
function ofProject({ signals, flows }: Vocabulary): MeasureOf[] {
  const measured = (id: string, title: string, fields: Readonly<Record<string, FieldJson>>) =>
    Object.entries(fields).flatMap(([name, field]): MeasureOf[] => {
      const named = `${title}, ${words(name)}`;
      if (field.kind === "money") return [one(`${id}.${name}`, named, "Yours", "chart", { from: id, measure: { sum: name } }, { means: { kind: "money", currency: field.currency }, adds: true })];
      if (field.kind === "duration") return [one(`${id}.${name}`, `${named}, slowest 5%`, "Yours", "chart", { from: id, measure: { p95: name } }, { means: DURATION })];
      if (field.kind === "number") return [one(`${id}.${name}`, named, "Yours", "chart", { from: id, measure: { avg: name } }, { means: { kind: "number", unit: field.unit } })];
      return [];
    });
  return [
    ...Object.entries(signals).filter(([id]) => !/^(metric|probe):/.test(id)).flatMap(([id, { title = sentence(id), fields }]) => [one(id, title, "Yours", "chart", { from: id, measure: "count" }), ...measured(id, title, fields)]),
    ...Object.entries(flows).flatMap(([id, { title = sentence(id) }]) => [one(id, title, "Yours", "steps", { from: id, measure: "count" }), one(`${id}.stuck`, `${title}, stuck`, "Yours", "alert", { from: id, measure: "count", where: [{ state: "stuck" }] }, { trouble: true })]),
  ];
}

/** A level is read now and then, a counter adds up, a histogram holds many values at once. */
export type Received = { name: string; unit: string; is: "level" | "counter" | "histogram"; /** It is sent as how much there was since the app started. */ sinceStart: boolean };
const UNITS: Record<string, MeasureOf["means"]> = ownNames({ ms: DURATION, "%": PERCENT, "1": { kind: "number", unit: "%" } });
const HOW = { level: { avg: "value" }, counter: { sum: "value" }, histogram: { p95: "value" } } as const satisfies Record<Received["is"], AskJson["measure"]>;
const TIMES = new Set(["ns", "us", "ms", "s", "min", "h"]);
/** What is drawn of a metric when nobody said. Of a histogram, its average hides what it was sent for. */
export const askOfMetric = ({ name, is }: Pick<Received, "name" | "is">) => ({ from: `metric:${name}`, measure: HOW[is] });
const ofMetric = ({ name, unit, is }: Received, said = name): MeasureOf =>
  one(`metric:${name}`, is === "histogram" ? `${said}, ${TIMES.has(unit) ? "slowest" : "highest"} 5%` : said, "Metrics", "chart", askOfMetric({ name, is }), { adds: is === "counter", means: UNITS[unit] ?? { kind: "reading", ...(unit && unit !== name.split(".").at(-1) && !unit.startsWith("{") && { unit }) } });

/** Everything that can be drawn here, by what it is about. `heard`: what Vigie received something of. */
export const measuresOf = (vocabulary: Vocabulary, heard: ReadonlySet<string>, received: readonly Received[], words = metricWords(received)): MeasureOf[] => [
  ...ofProject(vocabulary),
  ...RECORDED.filter((id) => heard.has(id)).flatMap((id) => ALWAYS[id]!),
  ...received.map((metric) => ofMetric(metric, words(metric.name))),
];

// ── What it can be split by ──────────────────────────────────────────────────────────────────────────────────────────

const NAMES: Record<string, string> = ownNames({ route: "Route", service: "Service", release: "Release", user: "Person", status: "Status", outcome: "Outcome", error: "Error", reason: "Reason", kind: "Job", attempt: "Try", code: "Code", host: "Host", text: "Statement", event: "Event", level: "Level", provider: "Provider", model: "Model", agent: "Agent", stop: "Why it stopped", from: "Came from", arrived: "Arrived on", state: "State", step: "Step", why: "Why" });
/** In the order people reach for them. The rest of a thing's fields come after. */
const FIRST: Partial<Record<Recorded, readonly string[]>> = {
  requests: ["route", "service", "status", "outcome", "release", "error", "user"],
  tasks: ["kind", "service", "outcome", "attempt", "release", "error"],
  calls: ["host", "service", "status", "outcome", "release"],
  statements: ["text", "route", "service", "release"],
  logs: ["event", "level", "service", "release", "error"],
  modelCalls: ["model", "agent", "provider", "outcome", "stop", "service", "release"],
  metrics: ["service"],
  visits: ["from", "campaign", "country", "device", "browser", "system", "language", "arrived", "service", "release"],
};
/** A page that a visit saw: one of several, each on a line of its own. */
const SAW: Part = { id: "page", label: "Page", fields: ["saw"], holds: true };
const SPLITS = new Set<FieldJson["kind"]>(["text", "choice", "flag"]);

/** What they can be narrowed to. */
export const narrowedBy = (vocabulary: Vocabulary, from: string): Part[] => [...partsOf(vocabulary, from), ...(from === "all:visits" ? [SAW] : [])];
/** What the events of one measure can be told apart by. What the project declared comes first. */
export function partsOf(vocabulary: Vocabulary, from: string): Part[] {
  const source = named(vocabulary, from, "from");
  if (source.is === "journey") return Object.keys(source.fields).filter((id) => ["reached", "step", "state", "service", "release"].includes(id)).map((id) => ({ id, label: NAMES[id] ?? sentence(id), fields: [id] }));
  if (source.is === "flow") return ["state", "step"].map((id) => ({ id, label: NAMES[id]!, fields: [id] }));
  const own = [...source.declared].filter((name) => SPLITS.has(source.fields[name]!.kind));
  return [
    ...own.map((name) => partOf(source.fields[name]!, name)),
    ...(FIRST[source.store] ?? []).filter((name) => !own.includes(name)).map((name) => (name === "route" && source.store === "requests" ? { id: "route", label: "Route", fields: ["method", "route"] } : partOf(source.fields[name]!, name))),
  ];
}
const partOf = (field: FieldJson, name: string): Part => ({ id: name, label: NAMES[name] ?? (name.startsWith("@") ? name.slice(1) : sentence(name)), fields: [name], ...("personal" in field && field.personal && { personal: true as const }) });

/** "GET /cart" back to its two fields: a value of a part is written with a space between them. */
export function filterOf({ id, fields: [first, second], holds }: Part, value: string): FilterJson {
  if (holds) return { [first!]: { contains: `\n${value}\n` } };
  if (value === "") return { [first!]: { missing: true } };
  if (second === undefined) return { [first!]: NUMBERS.has(id) ? Number(value) : value };
  const cut = value.indexOf(" ");
  return { [first!]: value.slice(0, cut), [second]: value.slice(cut + 1) };
}
const NUMBERS = new Set(["status", "attempt"]);
