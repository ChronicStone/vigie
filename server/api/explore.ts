import { type AskJson, type Problem, type Series } from "../../sdk/json/index.ts";
import { kindOfField } from "../access/personal.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { type Per, sqlOf } from "../answers/ask-sql.ts";
import { filterOf, type MeasureOf, measuresOf, narrowedBy, one, partsOf, RECORDED, type Received } from "../answers/measures.ts";
import { overOf, type Shape, shapeOf } from "../answers/shape.ts";
import { meaningIn } from "../answers/meaning.ts";
import { boundsOf } from "../definitions/show.ts";
import { isAccount, isPerson, loadNames, toldApart, whoIs } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { answer, type Bounds } from "../query/index.ts";
import { isKnown } from "../query/vocabulary.ts";
import { metricWords } from "../answers/metric-words.ts";
import { newestFirst } from "../answers/releases.ts";
import { withMetrics } from "../query/metric-names.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { told } from "./alerts.ts";
import { expanded, isMade, madeMetric, madeMetrics } from "./made-metrics.ts";
import { type About, aboutAsked, without } from "../lib/asked.ts";
import { halvesOf, narrowed, otherOf } from "../lib/two.ts";
import { aboutFailures, isBadPart } from "../answers/failing.ts";
import { asBefore, inKeys } from "../boards/names.ts";
import { spoken } from "../boards/table.ts";
import { addsUp } from "../answers/adds-up.ts";
import { addToDashboard, dashboards } from "./dashboards.ts";
import { type Actor, dt, HttpError, type ScopeInput } from "./http.ts";
import { projectHere, toCreate } from "./place.ts";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const PER: Record<Per, number> = { minute: MINUTE, hour: 60 * MINUTE, day: DAY };
const LINES = 7;
/** Fewer events than this, now and before, and the change is not said. */
const FEW = 5;
const MOST = 50;

/** What the page draws: a measure by name, one value of each thing it is narrowed to, and what it is split by. */
export type Asked = ScopeInput & { against?: "day" | "week"; top?: number } & (Named | { /** The question itself, by the keys of the catalog. */ ask: AskJson });
/** As links say it, and what was saved before the catalog. */
type Named = { show: string; only?: Record<string, string>; by?: string };

// ── What can be drawn here ───────────────────────────────────────────────────────────────────────────────────────────

/** The metrics received, and what each was sent with. */
async function received({ env, from, to }: ScopeInput): Promise<(Received & { attributes: string[] })[]> {
  const read = (table: string, is: string, sinceStart = "false") => `SELECT MetricName AS name, any(MetricUnit) AS unit, ${is} AS is, toUInt8(${sinceStart}) AS sinceStart, groupUniqArrayArray(40)(mapKeys(Attributes)) AS attributes FROM ${table} WHERE Environment = {env:String} AND TimeUnix >= toDateTime64({from:String}, 3) AND TimeUnix <= toDateTime64({to:String}, 3) GROUP BY name`;
  const rows = await query<Omit<Received, "sinceStart"> & { sinceStart: number; attributes: string[] }>(`SELECT * FROM (${read("metrics_gauge", "'level'")} UNION ALL ${read("metrics_sum", "if(max(AggregationTemporality = 2 AND NOT IsMonotonic), 'level', 'counter')", "max(IsMonotonic AND AggregationTemporality = 2)")} UNION ALL ${read("metrics_histogram", "'histogram'", "max(AggregationTemporality = 2)")}) ORDER BY name LIMIT 2000`, { params: { env, from: dt(Math.max(from, to - DAY)), to: dt(to) }, timeout: 10 });
  return rows.map(({ attributes, sinceStart, ...row }) => ({ ...row, sinceStart: Boolean(sinceStart), attributes: attributes.filter((name) => name !== "service.name" && !kindOfField(name)).sort() }));
}
type Metrics = Awaited<ReturnType<typeof received>>;

/** What a question can name here, metrics received included. */
export async function looking(input: ScopeInput, by: Actor) {
  const metrics = await received(input);
  const defined = boundsOf(projectHere() ?? DEFAULT_PROJECT, input, by);
  // What a definition names is offered under that name, and once.
  const named = (name: string) => new Set(Object.values(defined.vocabulary.signals[`metric:${name}`]?.fields ?? {}).map(({ attribute }) => attribute));
  const bounds = { ...defined, vocabulary: withMetrics(defined.vocabulary, metrics.map((metric) => ({ ...metric, attributes: metric.attributes.filter((attribute) => !named(metric.name).has(attribute)) }))) };
  const shown = (of: typeof partsOf) => (from: string) => of(bounds.vocabulary, from).filter((part) => !part.personal || bounds.sees.people === "shown");
  /** What both halves of one from two others have: a part of one alone would be divided by the whole of the other. */
  const inBoth = (of: ReturnType<typeof shown>) => (ask: Parameters<typeof halvesOf>[0]) => {
    const [first, second] = halvesOf(ask).map(({ from }) => of(from));
    return second ? first!.filter(({ fields }) => second.some((other) => other.fields.join() === fields.join())) : first!;
  };
  const [parts, narrows] = [shown(partsOf), shown(narrowedBy)];
  return { metrics, bounds, parts, partsOfAsk: inBoth(parts), narrowsOfAsk: inBoth(narrows) };
}
const everything = ({ bounds, metrics }: { bounds: Bounds; metrics: Metrics }, heard: ReadonlySet<string> = new Set(RECORDED)) => {
  const { signals, flows } = bounds.vocabulary;
  // A metric is offered once, from what was received, whatever definitions say of it.
  const made = madeMetrics().map(({ id, label, ask }) => one(id, label, MADE, "chart", /* It holds no SQL: that is refused when it is made. */ ask as MeasureOf["ask"], { adds: addsUp(ask) }));
  return [...made, ...measuresOf({ signals, flows }, heard, metrics)];
};
const MADE = "Made on screen";
const servicesOf = ({ services }: Pick<ScopeInput, "services">) => { const names = (services ?? "").split(",").filter(Boolean); return names.length ? [{ service: names }] : []; };

/** What Vigie heard something of in the last day of the period. When that is nothing at all, in the month before: a quiet night does not take the questions away. */
export async function heardLately({ bounds }: Pick<Awaited<ReturnType<typeof looking>>, "bounds">, { from, to }: ScopeInput): Promise<ReadonlySet<string>> {
  const heard = async (since: number) => {
    const lately = { ...bounds, time: { ...bounds.time, from: since } };
    const counted = await Promise.all(RECORDED.map(async (one) => [one, await answer({ from: one, measure: "count" }, lately)] as const));
    return new Set(counted.flatMap(([one, { state, ...told }]) => (state === "measured" && "data" in told && told.data.shape === "one" && told.data.value ? [one] : [])));
  };
  const lately = await heard(Math.max(from, to - DAY));
  return lately.size ? lately : heard(to - 30 * DAY);
}

/** What it can be narrowed to: the values seen most, of each thing it can be split by. */
export async function exploreValues(input: ScopeInput & { show: string; /** Part of a value, when the one looked for is not among the first. */ q?: string }, by: Actor) {
  const here = await looking(input, by);
  // On a dashboard it is anything of the catalog: one route, one job.
  const { ask } = measureNamed(here, input.show);
  const parts = here.partsOfAsk(ask).slice(0, 8);
  const like = (fields: readonly string[]) => (input.q ? [{ [fields.at(-1)!]: { contains: input.q } }] : []);
  const found = await Promise.all(parts.map((part) => answer({ from: ask.from, measure: "count", where: [...servicesOf(input), ...like(part.fields)], by: part.fields, top: 12 }, here.bounds)));
  return parts.flatMap(({ id, label }, i) => {
    const told = found[i]!;
    if (told.state !== "measured" || told.data.shape !== "groups") return [];
    const values = told.data.groups.flatMap(({ by: labels, value }) => { const name = nameOf(Object.values(labels)); return name ? [{ value: name, count: value ?? 0 }] : []; });
    return values.length ? [{ id, label, values, more: told.data.more }] : [];
  });
}
export type ExploreValues = Awaited<ReturnType<typeof exploreValues>>;

export const nameOf = (labels: readonly (string | null)[]) => labels.filter(Boolean).join(" ");
/** What an app calls `workspace.accountId` is an account to whoever reads. */
export const fieldSaid = (name: string) => (isAccount(name) ? "Account" : isPerson(name) ? "User" : spoken(name));
/** The same for who reads it: a customer or a person goes by a name. */
export const saidOf = (by: Readonly<Record<string, string | null>>) => nameOf(Object.entries(by).map(([field, label]) => label && whoIs(field, label)));
function measureNamed(here: Awaited<ReturnType<typeof looking>>, id: string): MeasureOf {
  const found = everything(here).find((each) => each.id === id);
  // Anything else of the catalog, by its key: one route, one job. How many there were is what can be said of all of them.
  if (!found && isKnown(here.bounds.vocabulary, id)) { const ask = { from: id, measure: "count" as const }; const { kind, watches } = aboutAsked(ask); return one(id, watches, "", kind as MeasureOf["about"], ask); }
  if (!found) throw new HttpError(404, `Nothing here is called ${id.replace(/^metric:/, "")}.`);
  return found;
}

// ── One question ─────────────────────────────────────────────────────────────────────────────────────────────────────

const STEPS = [10_000, 30_000, MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 30 * MINUTE, 60 * MINUTE, 180 * MINUTE, 240 * MINUTE, 360 * MINUTE, DAY];
/** Of lines that cross: more of them, and none can be followed. */
const FOLLOWED = 48;
export const stepOf = ({ from, to }: Pick<ScopeInput, "from" | "to">, most = 150) => STEPS.find((step) => (to - from) / step <= most) ?? 7 * DAY;
export const duration = (ms: number) => (ms % DAY === 0 ? `${ms / DAY}d` : `${ms / 1000}s`) as `${number}s`;

export type Line = Shape & { id: string; label: string; values: (number | null)[]; /** Over the whole period: how many in all, or the figure of all of them at once. */ whole: number | null; trouble: boolean; /** A release that another has replaced. */ old?: true };
export type Explored = {
  title: string;
  about: MeasureOf["about"] | About["kind"];
  means: ReturnType<typeof meaningIn>;
  /** Its numbers are so many a minute, an hour or a day. */
  per: Per | null;
  split: { id: string; label: string } | null;
  start: number;
  step: number;
  lines: Line[];
  /** Others were left out. */
  more: boolean;
  /** The other day, one value for each moment. Without a split, or for what does not add up: a whole is not on the scale of its parts. */
  past: (number | null)[] | null;
  /** Nothing to draw: why, in words. */
  nothing: "silent" | "nothing matched" | "not recorded" | "nothing to divide by" | null;
  problem: Problem | null;
  /** The question itself, only of the services that are chosen: what an alert watches, and what a dashboard keeps. */
  ask: AskJson;
  /** The same, of every service: what the page shows as chosen. */
  asked: AskJson;
  /** The same, to read and to change. */
  sql: string | null;
  cost: { ms: number; rowsRead: number };
};

type Here = Awaited<ReturnType<typeof looking>>;
type Question = Pick<Explored, "title" | "about" | "means" | "asked" | "ask"> & { /** With what stands behind the name of a metric made on screen. */ whole: AskJson; split: Explored["split"]; isTrouble: boolean; /** Only some of them. */ isNarrowed: boolean };
/** The question of an address, in the words of the SDK. */
function questionOf(here: Here, input: Named & Pick<ScopeInput, "services">): Question {
  const { ask, title, about } = measureNamed(here, input.show);
  const parts = here.narrowsOfAsk(ask);
  const split = here.partsOfAsk(ask).find(({ id }) => id === input.by);
  const only = Object.entries(input.only ?? {}).flatMap(([id, value]) => { const part = parts.find((each) => each.id === id); return part ? [filterOf(part, value)] : []; });
  // One that was made on screen keeps its name, not what it stands for today.
  const own: AskJson = isMade(input.show) ? { from: input.show, measure: ask.measure } : ask;
  return { ...asking(here, { ...narrowed(own, only), ...(split && { by: split.fields }) }, input), title, about };
}
/** The same for a question that is written whole. */
function asking(here: Here, given: AskJson, { services }: Pick<ScopeInput, "services">): Question {
  const { over: _over, top: _top, last: _last, ...asked } = given;
  const ask = narrowed(asked, servicesOf({ services }));
  const whole = expanded(ask);
  const gone = halvesOf(whole).find(({ from }) => !isKnown(here.bounds.vocabulary, from) && !from.startsWith("metric:"));
  if (gone) throw new HttpError(404, `Nothing here is called ${gone.from}.`);
  const fields = whole.by?.join();
  const part = fields && here.partsOfAsk(whole).find((each) => each.fields.join() === fields || asBefore({ from: whole.from, by: whole.by }).by?.join() === each.fields.join());
  const { kind, watches } = aboutAsked(whole);
  return {
    asked, ask, whole, title: madeMetric(ask.from)?.label ?? (whole.from.startsWith("metric:") ? wordsOf(here, whole.from.slice(7)) : watches), about: kind, means: meaningIn(here.bounds.vocabulary, whole),
    split: fields ? { id: part ? part.id : fields, label: part ? part.label : whole.by!.map(fieldSaid).join(", ") } : null,
    isTrouble: aboutFailures(whole), isNarrowed: (ask.where ?? []).length > 0,
  };
}

const wordsOf = ({ metrics }: Here, name: string) => metricWords(metrics)(name) ?? name;

/** What a link that says `show` and `only` asks. */
export const askFor = async (input: Named & ScopeInput, by: Actor) => questionOf(await looking(input, by), input).ask;

export async function explore(input: Asked, by: Actor): Promise<Explored> {
  const here = await looking(input, by);
  const { whole: ask, isTrouble, isNarrowed, ...about } = "ask" in input ? asking(here, input.ask, input) : questionOf(here, input);
  const { split } = about;
  /** A metric that nothing sent in this period: it was here before, and may be again. */
  const isSilent = halvesOf(ask).some(({ from }) => !isKnown(here.bounds.vocabulary, from));
  const adds = addsUp(ask);
  const step = stepOf(input, split ? FOLLOWED : undefined);
  const over = duration(step);
  const top = Math.min(MOST, input.top ?? ("ask" in input ? input.ask.top : undefined) ?? LINES);
  const { time } = here.bounds;
  const back = input.against && (input.against === "week" ? 7 : 1) * DAY;
  const earlier: Bounds | undefined = back ? { ...here.bounds, time: { ...time, from: time.from - back, to: time.to - back } } : undefined;

  const drawn = { ...ask, over, ...(split && { top }) } satisfies AskJson;
  const [told, past, whole, sums] = await Promise.all([
    answer(drawn, here.bounds),
    earlier && answer({ ...drawn, ...(split && { top: MOST }) }, earlier),
    earlier && split && !adds ? answer({ ...ask, by: undefined, over }, earlier) : undefined,
    // How many there were is the sum of the line. A percentile, a share or an average of moments is not the one of the whole.
    adds ? undefined : answer({ ...ask, ...(split && { top: MOST }) }, here.bounds),
    loadNames(ask.by),
  ]);

  const metric = here.metrics.find(({ name }) => ask.from === `metric:${name}`);
  // What is new in each sending, or the values of a histogram, take a page of SQL that nobody would change.
  const written = (per: Per | undefined) => (otherOf(ask) || metric?.sinceStart || metric?.is === "histogram" ? null : sqlOf(ask, here.bounds.vocabulary, { step, per, counter: metric?.is === "counter" }));
  const cost = told.state === "failed" ? { ms: 0, rowsRead: 0 } : { ms: Math.round(told.cost.ms), rowsRead: told.cost.rowsRead };
  if (told.state !== "measured" || told.data.shape !== "time" || !told.data.series.length) {
    return { ...about, step, start: Math.floor(input.from / step) * step, per: null, lines: [], more: false, past: null, nothing: isSilent ? "silent" : told.state === "no data" ? told.because : told.state === "failed" ? null : "silent", problem: told.state === "failed" && !isSilent ? told.problem : null, sql: told.state === "failed" ? null : written(undefined), cost };
  }

  const { more } = told.data;
  // The end of the period cuts the last step as now does.
  const series = told.data.series.map((one) => ({ ...one, points: one.points.map((point) => (point.at + step > input.to ? { ...point, open: true as const } : point)) }));
  const start = series[0]!.points[0]!.at;
  const highest = Math.max(0, ...series.flatMap(({ points }) => points.map(({ value }) => Math.abs(value ?? 0))));
  // Counting what does not exist gives zeros. Of failures, they are an answer.
  if (isNarrowed && (series.every(({ points }) => points.every(({ value }) => value === null)) || (!highest && adds && !isTrouble))) return { ...about, step, start, per: null, lines: [], more: false, past: null, nothing: "nothing matched", problem: null, sql: written(undefined), cost };
  const per = adds ? rateOf(highest / step) : null;
  const read = (points: Series["series"][number]["points"]) => overOf(points).map((value) => (value === null || !per ? value : (value / step) * PER[per]));
  const before = past?.state === "measured" && past.data.shape === "time" ? new Map(past.data.series.map(({ by: labels, points }) => [nameOf(Object.values(labels)), read(points)])) : undefined;
  const all = new Map(sums?.state !== "measured" ? [] : sums.data.shape === "one" ? [["", sums.data.value]] : sums.data.shape === "groups" ? sums.data.groups.map((group) => [nameOf(Object.values(group.by)), group.value]) : []);
  const found = toldApart(series.map(({ by: labels, points }): Line => {
    const name = nameOf(Object.values(labels));
    const values = read(points);
    const open = points.findIndex((point) => point.open);
    const was = before?.get(name) ?? (earlier && adds && before ? values.map(() => 0) : undefined);
    const shape = shapeOf(values, { start, step, closed: open < 0 ? values.length : open, before: earlier ? (was ?? values.map(() => null)) : undefined, ...(ask.measure === "count" && !otherOf(ask) && per && { enough: (average, ms) => (average / PER[per]) * ms >= FEW }) });
    return { id: name || "all", label: split ? saidOf(labels) || without(split.label) : about.title, values, ...shape, whole: adds ? points.reduce((sum, { value }) => sum + (value ?? 0), 0) : (all.get(name) ?? null), trouble: inTrouble(isTrouble, split && ask.by!, Object.values(labels), shape) };
  }));
  const lines = split?.id === "release" ? newestFirst(input.env, found, { start, step }) : found;
  const reference = split ? (whole?.state === "measured" && whole.data.shape === "time" ? read(whole.data.series[0]?.points ?? []) : null) : (before?.get("") ?? null);
  return { ...about, step, start, per, lines, more, past: reference, nothing: null, problem: null, sql: written(per ?? undefined), cost };
}

/** So many a minute, unless that is less than one. */
const rateOf = (each: number): Per => (each * PER.minute >= 1 ? "minute" : each * PER.hour >= 1 ? "hour" : "day");

/** Red is for a line in trouble at this moment: failures that have just gone up, or the part of a split that is made of failures. */
const inTrouble = (isTrouble: boolean, by: readonly string[] | null, labels: readonly (string | null)[], { now, change }: Shape) => Boolean(now) && ((by !== null && isBadPart(by, labels)) || (isTrouble && (change === "new" || (change !== null && change > 1))));

// ── Questions worth asking ───────────────────────────────────────────────────────────────────────────────────────────

export type Suggested = { title: string; ask: AskJson; values: (number | null)[] };

/** A few questions that this project can answer, each with its curve. */
export async function exploreAsk(input: ScopeInput, by: Actor): Promise<Suggested[]> {
  const here = await looking(input, by);
  const all = everything(here);
  const own = all.filter(({ group, ask, trouble }) => group === "Yours" && ask.measure === "count" && !trouble).slice(0, 4);
  const waiting = here.metrics.find(({ name }) => /(connection|pool)/i.test(name));
  const asked: { title: string; show: string; by?: string }[] = [
    { title: "Which route got slower?", show: "requests.p95", by: "route" },
    { title: "Which route fails?", show: "requests.failed", by: "route" },
    { title: "Which job waits?", show: "jobs.waited", by: "kind" },
    { title: "Which provider is slow?", show: "calls.p95", by: "host" },
    ...own.map(({ id, title }) => ({ title, show: id })),
    ...(waiting ? [{ title: metricWords(here.metrics)(waiting.name) ?? waiting.name, show: `metric:${waiting.name}` }] : []),
  ];
  const step = Math.max(10_000, Math.ceil((input.to - input.from) / 24 / 1000) * 1000);
  const drawn = await Promise.all(asked.map(async (one): Promise<Suggested | null> => {
    if (!all.some(({ id }) => id === one.show)) return null;
    const { asked: ask, whole: { by: _by, ...whole } } = questionOf(here, { ...one, services: input.services });
    const told = await answer({ ...whole, over: duration(step) }, here.bounds);
    if (told.state !== "measured" || told.data.shape !== "time") return null;
    const values = told.data.series[0]!.points.filter(({ open }) => !open).map(({ value }) => value);
    // Nothing to see behind a line at zero.
    return values.some(Boolean) ? { title: one.title, ask: inKeys(ask), values } : null;
  }));
  return drawn.filter((one) => one !== null).slice(0, 6);
}

// ── Kept questions ───────────────────────────────────────────────────────────────────────────────────────────────────

/** `at`: what the address of the page holds, as JSON, such as {"show":"requests.p95","by":"route"}. With "sql", it is asked by hand. */
export type Kept = { id: string; name: string; at: string };
const SCOPE = "explore";
/** What was kept of Explore, the queries of V1's console, and where a question can go: the dashboards made in the app, for the others live in a file, and who an alert can tell. */
export function exploreKept() {
  const rows = readable().query<Kept & { scope: string }, [string]>("SELECT id, name, scope, filter AS at FROM saved_views WHERE scope IN (?, 'console') ORDER BY name").all(SCOPE);
  return {
    saved: rows.map(({ id, name, scope, at }): Kept => ({ id, name, at: scope === SCOPE ? at : JSON.stringify({ sql: at }) })),
    boards: dashboards().flatMap(({ id, title, source }) => (source === "app" ? [{ id, title }] : [])),
    channels: told().map(({ name }) => name),
  };
}

export type Keeping = { name: string; at: string } & ({ in: "saved" } | { in: "dashboard"; dashboard?: string; /** Of a new one. */ called?: string; question: { ask: AskJson } | { env: string; sql: string; drawn: "lines" | "table" } });

/** Keeps the question itself: what is on the page is asked again each time someone looks. */
export async function keepQuestion(input: Keeping, by: Actor): Promise<{ id: string }> {
  const name = input.name.trim();
  if (!name) throw new HttpError(400, "Give it a name.");
  if (input.in === "saved") {
    const project = toCreate(by, "telemetry:read", "saved_views");
    const id = crypto.randomUUID();
    db.query("INSERT INTO saved_views (id, project_id, name, scope, filter) VALUES (?, ?, ?, ?, ?)").run(id, project, name, SCOPE, input.at);
    return { id };
  }
  const { dashboard, called, question } = input;
  if (!dashboard && !called?.trim()) throw new HttpError(400, "Give the dashboard a name.");
  if ("sql" in question) return addToDashboard({ dashboard, name: called, widget: { title: name, type: question.drawn, span: 12, sql: question.sql } }, by);
  return addToDashboard({ dashboard, name: called, panel: { title: name, ask: { ...question.ask, over: "auto" }, span: 6 } }, by);
}
