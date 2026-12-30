import { IS_LINE } from "../lib/counted.ts";
import { TOOK } from "../lib/took.ts";
import { slots } from "./app-runs.ts";
import { hasSlot, SILENT } from "../answers/blocked.ts";
import { registry } from "../extensions/index.ts";
import { accountName, loadPeople } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { dt, HttpError, scopeOf, scopeParams, type Scope, type ScopeInput } from "./http.ts";
import { openRuns, openWork, workerLife, type Life, type OpenRun } from "./open-runs.ts";
import { aboutOf } from "./runs.ts";

const MINUTE = 60_000;
const BEATS = 90;

export type Beating = { name: string; last: number; silent: boolean; beats: (number | null)[]; perMinute: number };
/** What each worker did in each step, as a share of the busiest one. null: it said nothing at all. */
export async function beatsOf(scope: Scope, workers: readonly Life[], since: number) {
  const minutes = Math.max(60, Math.ceil(((scope.to - since) / MINUTE) * 1.4));
  const step = Math.ceil((minutes * MINUTE) / BEATS);
  const from = scope.to - step * BEATS;
  const params = { ...scopeParams(scope), from: dt(from), start: from, step, workers: workers.map(({ worker }) => worker), instances: workers.map(({ instance }) => instance) };
  const slot = (time: string) => `intDiv(toUnixTimestamp64Milli(toDateTime64(${time}, 3)) - {start:Int64}, {step:Int64})`;
  const [runs, signs] = await Promise.all([
    query<{ worker: string; slot: number; n: number }>(`SELECT LogAttributes['workerId'] AS worker, ${slot("Timestamp")} AS slot, countIf(Kind = 'task') AS n FROM logs WHERE Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND worker IN {workers:Array(String)} GROUP BY worker, slot`, { params }),
    query<{ instance: string; slot: number }>(`SELECT Attributes['service.instance.id'] AS instance, ${slot("TimeUnix")} AS slot FROM metrics_gauge WHERE TimeUnix >= toDateTime64({from:String}, 3) AND TimeUnix <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND instance IN {instances:Array(String)} GROUP BY instance, slot`, { params }),
  ]);
  const most = Math.max(1, ...runs.map(({ n }) => n));
  const did = new Map(runs.map((row) => [`${row.worker} ${row.slot}`, row.n]));
  const said = new Set(signs.map((row) => `${row.instance} ${row.slot}`));
  const rows = workers.map(({ worker, instance, last }): Beating => {
    const until = Math.floor((last - from) / step);
    const beats = Array.from({ length: BEATS }, (_, i) => (i > until ? null : did.has(`${worker} ${i}`) ? did.get(`${worker} ${i}`)! / most : said.has(`${instance} ${i}`) || i === until ? 0 : i < until && beatsBefore(did, said, { worker, instance }, i) ? 0 : null));
    const recent = Math.max(1, Math.round((5 * MINUTE) / step));
    const now = Array.from({ length: recent }, (_, i) => did.get(`${worker} ${BEATS - 1 - i}`) ?? 0).reduce((a, b) => a + b, 0);
    return { name: worker, last, silent: scope.to - last > SILENT, beats, perMinute: now / ((recent * step) / MINUTE) };
  });
  return { from, to: scope.to, rows };
}
const beatsBefore = (did: ReadonlyMap<string, number>, said: ReadonlySet<string>, { worker, instance }: Pick<Life, "worker" | "instance">, i: number) => [i - 1, i - 2].some((j) => did.has(`${worker} ${j}`) || said.has(`${instance} ${j}`));

const HOUR = 60 * MINUTE;
export type WorkerRow = Beating & {
  /** Gone without a run in its hands: a deploy, a scale down. Only worth a line for an hour. */
  stopped: boolean;
  /** Runs it has in its hands, the oldest first. */
  holds: { id: string; about: string; kind: string; customer: string; since: number }[];
  /** Runs that wait behind them. */
  behind: number;
  /** In MB. null when it does not say. */
  memory: number | null;
};

/** Every worker, those that hold work without a word first. */
export async function workerBoard(input: ScopeInput) {
  await loadPeople();
  const scope = scopeOf(input, 60);
  const heard = workerLife(scope);
  const [life, { runs, depths }] = await Promise.all([heard, openWork(scope, { life: heard })]);
  const taken = Map.groupBy(runs.filter(hasSlot), ({ worker }) => worker);
  const known = [...life.values()].filter(({ worker, last }) => scope.to - last < HOUR || taken.has(worker));
  const first = Math.min(scope.to - HOUR, ...known.filter(({ worker }) => taken.has(worker)).map(({ last }) => last - 20 * MINUTE));
  const [{ from, to, rows }, memory] = await Promise.all([
    beatsOf(scope, known, first),
    query<{ instance: string; mb: number }>(`SELECT Attributes['service.instance.id'] AS instance, argMax(Value * if(MetricUnit = 'By', 1 / 1048576, 1), TimeUnix) AS mb FROM metrics_gauge WHERE TimeUnix >= toDateTime64({from:String}, 3) AND TimeUnix <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND MetricName = 'process.memory.usage' GROUP BY instance`, { params: { ...scopeParams(scope), from: dt(first) } }),
  ]);
  const workers = rows.map((row): WorkerRow => {
    const holds = (taken.get(row.name) ?? []).toSorted((a, b) => a.started - b.started);
    const held = new Set(holds.filter(({ state }) => state === "held").map(({ kind }) => kind));
    return { ...row, stopped: row.silent && !holds.length, silent: row.silent && holds.length > 0, holds: holds.map((run) => ({ id: run.id, about: aboutOf(run.key), kind: run.kind, customer: accountName(run.accountId), since: run.started })), behind: [...held].reduce((sum, kind) => sum + (depths.get(kind)?.waiting ?? 0), 0), memory: memory.find(({ instance }) => instance === life.get(row.name)?.instance)?.mb ?? null };
  });
  return { from, to, slots: slots(), workers: workers.toSorted((a, b) => Number(b.silent) - Number(a.silent) || Number(a.stopped) - Number(b.stopped) || a.name.localeCompare(b.name, "en", { numeric: true })) };
}

/** A name that comes this long after another has gone took its place: a deploy starts a new one for each. */
const TAKES_OVER = 30 * MINUTE;
/** Who was there since midnight, on one lane for each place, and the releases that came meanwhile. Two marks less than a minute apart are one release that reached them all. */
export async function workerDay({ env, to, day }: { env: string; to: number; day: number }) {
  const scope = scopeOf({ env, from: day, to });
  const rows = await query<{ worker: string; release: string; since: number; until: number }>("SELECT LogAttributes['workerId'] AS worker, ServiceVersion AS release, toUnixTimestamp64Milli(toDateTime64(min(Timestamp), 3)) AS since, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS until FROM logs WHERE Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND worker != '' GROUP BY worker, release ORDER BY since", { params: scopeParams(scope) });
  const lanes: { name: string; release: string; from: number; to: number }[][] = [];
  for (const { worker, release, since, until } of rows) {
    const one = { name: worker, release, from: since, to: until };
    const lane = lanes.find((held) => held.at(-1)!.name === worker) ?? lanes.find((held) => since >= held.at(-1)!.to - MINUTE && since - held.at(-1)!.to < TAKES_OVER);
    if (lane) lane.push(one); else lanes.push([one]);
  }
  const first = new Map<string, number>();
  for (const { release, since } of rows) if (release) first.set(release, Math.min(first.get(release) ?? Infinity, since));
  // The one that was there at midnight came before.
  const releases = [...first].map(([name, at]) => ({ name, at })).filter(({ at }) => at - day > 10 * MINUTE).toSorted((a, b) => a.at - b.at);
  return { from: day, to, lanes, releases, workers: new Set(rows.map(({ worker }) => worker)).size };
}
export type WorkerDay = Awaited<ReturnType<typeof workerDay>>;

const LANES = 120;
/** The lines of one worker. A line the app writes itself has the name of its process. */
const SAID = "(LogAttributes['workerId'] = {worker:String} OR (InstanceId = {instance:String} AND LogAttributes['workerId'] IN ('', {instance:String})))";
/** One worker: since when and on which release, what it did in each queue, what it said last, and its memory. */
export async function workerFile(input: ScopeInput & { name: string }) {
  const scope = scopeOf(input, 60);
  const life = await workerLife(scope);
  const open = await openRuns(scope, { life });
  const one = life.get(input.name);
  if (!one) throw new HttpError(404, "This worker said nothing in the last 24 hours, and holds nothing.");
  const from = Math.min(scope.to - HOUR, one.last - 20 * MINUTE);
  const step = Math.ceil((scope.to - from) / LANES);
  const held = open.filter((run) => run.worker === input.name && hasSlot(run));
  const day = scope.to - 24 * HOUR;
  // The start of a run is only worth a line while it has not ended.
  const params = { ...scopeParams(scope), from: dt(from), day: dt(day), start: from, step, worker: input.name, instance: one.instance, holds: held.map(({ id }) => id) };
  const time = "Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String}";
  const [marks, logs, memory, releases] = await Promise.all([
    query<{ kind: string; slots: [number, number][]; runs: number; failed: number }>(`SELECT TaskKind AS kind, groupArray((slot, n)) AS slots, sum(n) AS runs, sum(bad) AS failed FROM (SELECT countIf(Outcome = 'failed') AS bad, TaskKind, intDiv(toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) - {start:Int64}, {step:Int64}) AS slot, count() AS n FROM logs WHERE ${time} AND Kind = 'task' AND LogAttributes['workerId'] = {worker:String} GROUP BY TaskKind, slot) GROUP BY kind ORDER BY runs DESC`, { params }),
    query<{ id: string; at: number; level: string; says: string; kind: string; took: number | null }>(`SELECT TaskKind AS kind, ${TOOK} AS took, EventId AS id, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, lower(SeverityText) AS level, if(trim(Body) = '', trim(concat(if(Operation = '', Kind, Operation), ' ', Route)), Body) AS says FROM logs WHERE ${time} AND ${SAID} AND ${IS_LINE} AND (LogAttributes['action'] != 'task.started' OR TaskId IN {holds:Array(String)}) ORDER BY Timestamp DESC LIMIT 10`, { params }),
    query<{ slot: number; mb: number }>(`SELECT intDiv(toUnixTimestamp64Milli(toDateTime64(TimeUnix, 3)) - {start:Int64}, {step:Int64}) AS slot, avg(Value * if(MetricUnit = 'By', 1 / 1048576, 1)) AS mb FROM metrics_gauge WHERE ${time.replaceAll("Timestamp", "TimeUnix")} AND MetricName = 'process.memory.usage' AND Attributes['service.instance.id'] = {instance:String} GROUP BY slot`, { params }),
    query<{ release: string; since: number }>(`SELECT ServiceVersion AS release, toUnixTimestamp64Milli(toDateTime64(min(Timestamp), 3)) AS since FROM logs WHERE ${time.replace("{from:String}", "{day:String}")} AND ${SAID} GROUP BY release ORDER BY max(Timestamp) DESC LIMIT 1`, { params }),
  ]);
  const mine = Map.groupBy(held, ({ kind }) => kind);
  const heard = new Map(memory.map((row) => [Number(row.slot), row.mb]));
  const lanes = [...mine.keys()].filter((kind) => !marks.some((row) => row.kind === kind)).map((kind) => ({ kind, slots: [] as [number, number][], runs: 0, failed: 0 })).concat(marks);
  return {
    name: input.name,
    from,
    to: scope.to,
    step,
    last: one.last,
    release: releases[0]?.release ?? "",
    /** Its first sign on this release. null: it was there a day ago already. */
    since: releases[0] && releases[0].since > day + 10 * MINUTE ? releases[0].since : null,
    runs: marks.reduce((sum, { runs }) => sum + runs, 0),
    failed: marks.reduce((sum, { failed }) => sum + failed, 0),
    lanes: lanes
      .map(({ kind, slots: did, runs }) => ({ kind, runs, bars: Array.from({ length: LANES }, (_, i) => Number(did.find(([slot]) => Number(slot) === i)?.[1] ?? 0)), taken: (mine.get(kind) ?? []).map((run: OpenRun) => ({ id: run.id, since: run.started, held: run.state === "held" })), slots: registry.catalog.tasks[kind]?.concurrency ?? null }))
      .toSorted((a, b) => Number(b.taken.some(({ held }) => held)) - Number(a.taken.some(({ held }) => held)) || b.runs - a.runs),
    /** The newest first. */
    logs,
    memory: memory.length ? Array.from({ length: LANES }, (_, i) => heard.get(i) ?? null) : null,
  };
}
export type WorkerFile = Awaited<ReturnType<typeof workerFile>>;
