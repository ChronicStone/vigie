import { reading } from "../access/reading.ts";
import { query, whenFree } from "../lib/clickhouse.ts";

/**
 * How much of a sending is new. Most clients of OpenTelemetry send how much there was since their app started, again each
 * time. It is worked out once, when the sending arrives, from the one before it, and kept with it: a question then adds up
 * numbers. Worked out by each question, it took the memory of the store to put a week of sendings in order.
 */
type Row = { Project: string; Environment: string; ServiceName: string; MetricName: string; Attributes: Record<string, string>; TimeUnix: string; StartUnix: string; AggregationTemporality: number };
export type Counter = Row & { Value: number; IsMonotonic: boolean; Added?: number };
export type Histogram = Row & { Count: number; Sum: number; BucketCounts: number[]; ExplicitBounds: number[]; Holds?: number; NewCount?: number; NewSum?: number; NewCounts?: number[] };
/** Of a sending: nothing that is known to be new, all of it, or what is more than the time before. */
export const HOLDS = { nothing: 0, all: 1, more: 2 } as const;

type Heard = { first: string; last: string };
type Last = { at: string; value: number; sum: number; counts: readonly number[]; /** The service it is of. */ of: string };
const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
/** A process that started since then had nothing to say before. */
export const JUST_BEFORE = 10 * MINUTE;
/** How far back the last sending of each series is looked for when Vigie starts. */
export const LOOK_BACK = 60 * MINUTE;
/** Series, and steps of histograms, that are remembered: some 40 MB in all, on a server that receives that many. */
const MOST = 100_000;
const MOST_STEPS = 3_000_000;
/** What one weighs when there are too many: a histogram takes the place of several. */
const weightOf = ({ counts }: Last) => 1 + (counts.length * MOST) / MOST_STEPS;
/** When Vigie starts, one service cannot take the place of all others either. */
const OF_ONE = MOST / 10;
/** A clock that is this far ahead is wrong. */
const AHEAD = 5 * MINUTE;
const PATIENCE = 10_000;

/** Written by us, always the same length: they are in the order of the time they say. */
const time = (at: string) => Date.parse(`${at.replace(" ", "T").slice(0, 23)}Z`);
const written = (at: number) => `${new Date(at).toISOString().slice(0, 23).replace("T", " ")}000000`;
const byName = (of: Record<string, string>) => Object.keys(of).sort().map((name) => [name, of[name]]);
const seriesOf = (row: Row, steps?: readonly number[]) => Bun.hash(JSON.stringify([row.Project, row.Environment, row.ServiceName, row.MetricName, byName(row.Attributes), steps])).toString(36);
type Process = Pick<Row, "Project" | "Environment" | "ServiceName"> & { instance: string };
const serviceOf = ({ Project, Environment, ServiceName }: Pick<Row, "Project" | "Environment" | "ServiceName">) => JSON.stringify([Project, Environment, ServiceName]);
const processOf = ({ Project, Environment, ServiceName, instance }: Process, metric = "") => JSON.stringify([Project, Environment, ServiceName, instance, metric]);
const before = (one: Heard | undefined, at: number) => one !== undefined && time(one.first) < at - 1_000;

export class SinceLast {
  readonly #last = new Map<string, Last>();
  #steps = 0;
  /** When each process was first heard and last, and each metric of each process. */
  readonly #heard = new Map<string, Heard>();
  /** Services with too many to remember all of them: one that is not known may be an old one. */
  #forgot = new Set<string>();

  counter(row: Counter): Counter {
    if (row.AggregationTemporality !== 2 || !row.IsMonotonic) return { ...row, Added: row.Value };
    const [holds, last] = this.#holds(row, seriesOf(row), { value: row.Value, sum: 0, counts: [] });
    return { ...row, Added: holds === HOLDS.nothing ? 0 : holds === HOLDS.all ? row.Value : row.Value - last!.value };
  }

  histogram(row: Histogram): Histogram {
    if (row.AggregationTemporality !== 2) return { ...row, Holds: HOLDS.all, NewCount: row.Count, NewSum: row.Sum, NewCounts: [] };
    const [holds, last] = this.#holds(row, seriesOf(row, row.ExplicitBounds), { value: row.Count, sum: row.Sum, counts: row.BucketCounts });
    if (holds !== HOLDS.more) return { ...row, Holds: holds, NewCount: holds ? row.Count : 0, NewSum: holds ? row.Sum : 0, NewCounts: [] };
    const more = row.Count - last!.value;
    // Nothing came since: no step is written, and that is most of the sendings of a quiet app.
    return { ...row, Holds: more ? holds : HOLDS.nothing, NewCount: more, NewSum: more ? row.Sum - last!.sum : 0, NewCounts: more ? row.BucketCounts.map((count, i) => Math.max(0, count - (last!.counts[i] ?? 0))) : [] };
  }

  #holds(row: Row, series: string, now: Omit<Last, "at" | "of">): [holds: number, before?: Last] {
    const { TimeUnix: at, StartUnix: start } = row;
    const process = { ...row, instance: row.Attributes["service.instance.id"] ?? "" };
    const [whole, metric] = [this.#hear(processOf(process), at), this.#hear(processOf(process, row.MetricName), at)];
    const last = this.#last.get(series);
    // One that comes late, or twice: what it says is in the one that came first.
    if (last && at <= last.at) return [HOLDS.nothing];
    // A time that has not come yet would make all that comes until then late.
    const ahead = time(at) > Date.now() + AHEAD;
    this.#keep(series, { at: ahead ? (last?.at ?? written(Date.now())) : at, of: serviceOf(row), ...now }, last);
    // It started again since, whether it has counted less by now or already more.
    if (last) return start > last.at || now.value < last.value ? [HOLDS.all] : [HOLDS.more, last];
    return [this.#isNew({ at: time(at), start: time(start), whole, metric, isNamed: process.instance !== "", isWhole: !this.#forgot.has(serviceOf(row)) }) ? HOLDS.all : HOLDS.nothing];
  }
  /** Of the first sending of a series: whether it counted nothing before that Vigie should have heard. */
  #isNew({ at, start, whole, metric, isNamed, isWhole }: { at: number; start: number; whole?: Heard; metric?: Heard; isNamed: boolean; /** Nothing of its service was forgotten. */ isWhole: boolean }) {
    if (start >= at - JUST_BEFORE) return true;
    // Two processes that say no name are one here, and either may have counted for long.
    if (!isNamed || !isWhole) return false;
    // An app sends all it counts, each time. So a label that was not there a moment ago is new, and so is a metric of a process that was heard since its start, or for long.
    return before(metric, at) || (before(whole, at) && time(whole!.first) <= start + JUST_BEFORE) || (whole !== undefined && time(whole.first) <= at - LOOK_BACK);
  }
  /** What was known of it until now. */
  #hear(one: string, at: string) {
    const known = this.#heard.get(one);
    this.#heard.set(one, { first: known && known.first < at ? known.first : at, last: known && known.last > at ? known.last : at });
    return known;
  }

  #keep(series: string, last: Last, before?: Last) {
    this.#steps += last.counts.length - (before?.counts.length ?? 0);
    this.#last.set(series, last);
    if (this.#last.size > MOST || this.#steps > MOST_STEPS) this.#forgetOldest();
  }
  /**
   * A tenth of all goes, from the services that have the most, and of each those heard the longest ago. What they counted
   * meanwhile is not known when they come back. A service with an id in a label pays for it alone: the others lose nothing.
   */
  #forgetOldest() {
    const services = Map.groupBy(this.#last, ([, { of }]) => of);
    const weights = new Map([...services].map(([of, all]) => [of, all.reduce((sum, [, last]) => sum + weightOf(last), 0)]));
    const most = 0.9 * weights.values().reduce((sum, weight) => sum + weight, 0);
    // What each may keep, so that all of them together fit: the small ones take less, and leave the rest to the others.
    let [left, share] = [most, 0];
    const sorted = [...weights].toSorted(([, a], [, b]) => a - b);
    for (const [i, [, weight]] of sorted.entries()) {
      share = left / (sorted.length - i);
      if (weight > share) break;
      left -= weight;
    }
    for (const [of, weight] of sorted) {
      if (weight <= share) continue;
      if (!this.#forgot.has(of)) console.warn(`More than ${MOST.toLocaleString("en-US")} series of metrics count since the start of their app, and ${(JSON.parse(of) as string[])[2] || "a service without a name"} has the most: ${services.get(of)!.length.toLocaleString("en-US")}. Its oldest are forgotten first: is an id part of a label?`);
      this.#forgot.add(of);
      let over = weight - share;
      for (const [series, last] of services.get(of)!.toSorted(([, a], [, b]) => (a.at < b.at ? -1 : 1))) {
        if (over <= 0) break;
        this.#last.delete(series);
        this.#steps -= last.counts.length;
        over -= weightOf(last);
      }
    }
  }

  /** Services that send more series than are remembered: their counters are too low, and somebody must be told. */
  tooMany(project: string) {
    return [...this.#forgot].flatMap((of) => { const [Project, , service] = JSON.parse(of) as string[]; return Project === project ? [service!] : []; });
  }

  /** What was not heard for a day has stopped. */
  forget(now = Date.now()) {
    const old = written(now - DAY);
    for (const [series, { at, counts }] of this.#last) if (at < old) { this.#last.delete(series); this.#steps -= counts.length; }
    for (const [process, { last }] of this.#heard) if (last < old) this.#heard.delete(process);
    if (this.#last.size < MOST / 2 && this.#steps < MOST_STEPS / 2) this.#forgot.clear();
  }

  /** The last sending of each series before Vigie stopped, so that nothing counted meanwhile is lost. It may have been away for the night. */
  async learn() {
    const by = "Project, Environment, ServiceName, MetricName, Attributes";
    const ask = <T>(sql: string) => reading("everything", () => whenFree(() => query<T>(sql, { timeout: 20 }), 12));
    const [latest] = await ask<{ at: string }>(`SELECT toString(max(at)) AS at FROM (${["metrics_sum", "metrics_histogram"].map((table) => `SELECT max(TimeUnix) AS at FROM ${table} WHERE AggregationTemporality = 2 AND TimeUnix >= now() - INTERVAL 1 DAY AND TimeUnix <= now() + INTERVAL 5 MINUTE`).join(" UNION ALL ")})`);
    const since = `AggregationTemporality = 2 AND TimeUnix >= toDateTime64('${latest!.at}', 9) - INTERVAL 1 HOUR AND TimeUnix <= now() + INTERVAL 5 MINUTE`;
    type Known = Omit<Row, "TimeUnix" | "StartUnix" | "AggregationTemporality"> & { At: string };
    const rest = { TimeUnix: "", StartUnix: "", AggregationTemporality: 2 };
    const counters = await ask<Known & { value: number }>(`SELECT ${by}, toString(max(TimeUnix)) AS At, argMax(Value, TimeUnix) AS value FROM metrics_sum WHERE ${since} AND IsMonotonic GROUP BY ${by} ORDER BY At DESC LIMIT ${OF_ONE} BY Project, Environment, ServiceName LIMIT ${MOST}`);
    const histograms = await ask<Known & { value: number; sum: number; counts: number[]; steps: number[] }>(`SELECT ${by}, ExplicitBounds AS steps, toString(max(TimeUnix)) AS At, argMax(Count, TimeUnix) AS value, argMax(Sum, TimeUnix) AS sum, argMax(BucketCounts, TimeUnix) AS counts FROM metrics_histogram WHERE ${since} GROUP BY ${by}, ExplicitBounds ORDER BY At DESC LIMIT ${OF_ONE / 5} BY Project, Environment, ServiceName LIMIT ${MOST / 5}`);
    const heard = await ask<Process & Heard & { MetricName: string }>(["metrics_sum", "metrics_histogram"].map((table) => `SELECT Project, Environment, ServiceName, MetricName, Attributes['service.instance.id'] AS instance, toString(min(TimeUnix)) AS first, toString(max(TimeUnix)) AS last FROM ${table} WHERE ${since} AND instance != '' GROUP BY Project, Environment, ServiceName, MetricName, instance`).join(" UNION ALL "));
    // What came while the store was asked is later, and right.
    for (const { value, ...row } of counters) this.#learnt(seriesOf({ ...row, ...rest }), { at: row.At, of: serviceOf(row), value, sum: 0, counts: [] });
    for (const { value, sum, counts, steps, ...row } of histograms) this.#learnt(seriesOf({ ...row, ...rest }, steps), { at: row.At, of: serviceOf(row), value, sum, counts });
    // There may be more of these in the store than were read.
    for (const [rows, most] of [[counters, MOST], [histograms, MOST / 5]] as const) for (const [of, its] of Map.groupBy(rows, serviceOf)) if (its.length >= most / 10 || rows.length === most) this.#forgot.add(of);
    for (const { MetricName, first, last, ...process } of heard) for (const one of [processOf(process), processOf(process, MetricName)]) for (const at of [first, last]) this.#hear(one, at);
  }
  /** A sending that waits on disk, as it was worked out when it came. The store does not know of it yet, and it is the last one all the same. */
  waiting(row: Counter | Histogram) {
    if (row.AggregationTemporality !== 2 || ("Value" in row && !row.IsMonotonic)) return;
    const process = { ...row, instance: row.Attributes["service.instance.id"] ?? "" };
    if (process.instance) for (const one of [processOf(process), processOf(process, row.MetricName)]) this.#hear(one, row.TimeUnix);
    if ("Value" in row) this.#learnt(seriesOf(row), { at: row.TimeUnix, of: serviceOf(row), value: row.Value, sum: 0, counts: [] });
    else this.#learnt(seriesOf(row, row.ExplicitBounds), { at: row.TimeUnix, of: serviceOf(row), value: row.Count, sum: row.Sum, counts: row.BucketCounts });
  }
  #learnt(series: string, last: Last) {
    const known = this.#last.get(series);
    if (!known || known.at < last.at) this.#keep(series, last, known);
  }
}

/** Tries until the store answers, and no longer than apps can wait. Without it, the first sending of each series says nothing new. */
export async function learnt(since: SinceLast, patience = PATIENCE) {
  const until = Date.now() + patience;
  const tried = async (): Promise<void> => {
    try {
      await since.learn();
    } catch (error) {
      if (Date.now() < until) return Bun.sleep(1_000).then(tried);
      console.error(`Could not read the last counters. What was counted while Vigie was stopped is not known: ${String(error).slice(0, 300)}`);
    }
  };
  await Promise.race([tried(), Bun.sleep(patience)]);
}
