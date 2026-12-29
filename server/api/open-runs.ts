import { config } from "../config.ts";
import { appDb } from "../lib/appdb.ts";
import { query, type Params } from "../lib/clickhouse.ts";
import { heldBy, SILENT } from "../answers/blocked.ts";
import { pendingFromApp } from "./app-runs.ts";
import { type Older, olderOf } from "./older-tries.ts";
import { dt, type Scope } from "./http.ts";
import { keep } from "./keep.ts";
import { standsIn } from "../state/stands.ts";
import { uncounted } from "../state/uncounted.ts";
import { holding, letGo, switchesAt, type Switch } from "./switches.ts";

/**
 * The runs that are not finished, worked out from what the app says about each one: a span event `task.recorded` when it
 * enters its queue, a log `task.started` when a worker takes it, and a log `task.attempt` when a try ends. The last thing
 * said about a run is where it stands. The store writes each of them in `run_events` as it arrives.
 */
export type OpenRun = {
  id: string;
  kind: string;
  key: string;
  /** What it is about, when the app says it apart from the key. The key otherwise. */
  subject: string;
  accountId: string;
  /** held: a worker took it and has said nothing since, or its queue `passed` it by. */
  state: "waiting" | "scheduled" | "running" | "held";
  /** Its queue went on without it and it never ended: its worker died with it, or nobody took it. It holds up no other. */
  passed?: true;
  /** When it entered its queue. */
  since: number;
  /** Tries that ended. */
  tries: number;
  /** Those of them that did not fail: it was too early, and it comes back. */
  putOff: number;
  /** When it is tried next, or 0 when it only waits for its turn. */
  next: number;
  /** When a worker took it, while it runs. */
  started: number;
  worker: string;
  /** Why the last try did not work. */
  code: string;
  traceId: string;
  /** The switch that is off, for one that waits behind it. It is `scheduled`: it comes when somebody says so, and is never late. */
  heldBy: string;
};

const [HOUR, DAY] = [3_600_000, 86_400_000];
/** A run that entered its queue before this, and was not planned for later, is not looked for. A worker can be gone since Friday. */
export const LOOK_BACK = 7 * DAY;
/**
 * Its queue is an hour further: nobody will take it any more. How far a queue is, is when the runs it took last had entered
 * it: a queue that is an hour behind is not further than what waits.
 */
const PASSED_BY = HOUR;
/** So many of each queue in each state, the first come first. They are counted whole. */
export const MOST = 5000;
const MOST_OF_EACH = 1000;
/** The runs that were taken last in each queue. The middle one says how far it is: one that was let through first does not. */
const LAST_TAKEN = 20;

/** Nothing else of the scope: half of the parts of a page ask this at the same moment, and the same question is sent once. */
const paramsAt = ({ to, env }: Scope) => ({ week: dt(to - LOOK_BACK), day: dt(to - DAY), to: dt(to), now: to, env });
const during = (from: string) => `Timestamp >= toDateTime64({${from}:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String}`;
const [PERIOD, LAST_DAY, WEEK] = [during("from"), during("day"), during("week")];
const ms = (column: string) => `toUnixTimestamp64Milli(toDateTime64(${column}, 3))`;
/** Most runs are over. Which are not is asked with two numbers about each, and the rest only of those. */
const IS_OPEN = "maxIf(Place, Settled) < max(Place)";

/** When it entered its queue. A run that was tried and is written down again enters it once more. */
const ENTERED = "if(argMax(Said, Place) = 'recorded' AND max(Said != 'recorded'), max(Place), min(Place))";

const MANY = 2_000_000;
/** Up to so many events in the period, the runs that went through twice are looked for: 30 MB. In a month of 17 million it took more than a small store has. */
const FEW = 1_000_000;
const HALF_DAY = DAY / 2;
const KEPT = 10 * 60_000;
/** Where the runs that matter are read: `from` gives some columns of what was said, `open` those that may not be over. What is older is only of such runs. */
type Said = { before: string[]; from: (columns: string, only: string, ofOlder?: string) => string; open: string; lately: string; params: Params; /** How many events a week has. */ weekly: number };
/**
 * A week of a million things a day is read each time. One that is much more is read in two: all of the last half day or so,
 * and of what is older only the runs that were not over when that began. Which those were is found one half day after the
 * other, in the memory of one, and kept for ten minutes.
 */
async function saidOf({ env, to }: Scope): Promise<Said> {
  const HERE = "Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp < toDateTime64({until:String}, 3)";
  const read = <T>(sql: string, from: number, until: number, runs?: string[]) => query<T>(sql, { params: { env, from: dt(from), until: dt(until), runs } });
  const recent = Math.floor(to / HALF_DAY) * HALF_DAY - HALF_DAY;
  // A reminder for in two weeks is written down long before its time. Kept a little longer than its answer, so that none is missed as the week moves on.
  const planned = await keep(`planned ${env} ${Math.floor(to / KEPT)}`, KEPT, () => query<{ run: string }>(
    `SELECT toString(Run) AS run FROM run_events WHERE Environment = {env:String} AND Timestamp <= toDateTime64({to:String}, 3) AND Run IN (SELECT Run FROM run_events WHERE Environment = {env:String} AND Timestamp < toDateTime64({edge:String}, 3) AND RunAt != '' AND ${DUE} >= {since:Int64}) GROUP BY Run HAVING ${IS_OPEN} LIMIT 100000`,
    { params: { env, to: dt(to), edge: dt(to - LOOK_BACK + 2 * KEPT), since: to - LOOK_BACK } },
  ));
  const PLANNED = "Environment = {env:String} AND Timestamp < toDateTime64({week:String}, 3) AND Run IN (SELECT run FROM planned)";
  const all = (columns: string, parts: string[], ofOlder: string) => `(${[...parts, ...(planned.length ? [PLANNED + ofOlder] : [])].map((part) => `SELECT ${columns} FROM run_events WHERE ${part}`).join(" UNION ALL ")})`;
  const andPlanned = planned.length ? " UNION ALL SELECT run FROM planned" : "";
  const withPlanned = planned.length ? ["planned AS (SELECT toUInt64(arrayJoin({planned:Array(String)})) AS run)"] : [];
  const plannedRuns = planned.length ? { planned: planned.map(({ run }) => run) } : {};
  const weekly = await keep(`run events ${env} ${recent}`, KEPT, async () => Number((await read<{ n: number }>(`SELECT count() AS n FROM run_events WHERE ${HERE}`, to - LOOK_BACK, to))[0]!.n));
  if (weekly <= MANY) return { before: withPlanned, from: (columns, only, ofOlder = only) => all(columns, [WEEK + only], ofOlder), open: `SELECT Run FROM run_events WHERE ${WEEK} GROUP BY Run HAVING ${IS_OPEN}${andPlanned}`, lately: LAST_DAY, params: plannedRuns, weekly };
  const left = await keep(`left open ${env} ${recent}`, KEPT, async () => {
    const found = new Set<string>();
    for (let from = recent - LOOK_BACK; from < recent; from += HALF_DAY)
      for (const { run } of await read<{ run: string }>(`SELECT toString(Run) AS run FROM run_events WHERE ${HERE} GROUP BY Run HAVING ${IS_OPEN} LIMIT 500000`, from, from + HALF_DAY)) found.add(run);
    if (!found.size) return [];
    // One that went over midnight was not over at the end of a day, and is since.
    return read<{ run: string; since: number }>(`SELECT toString(Run) AS run, ${ms("min(Timestamp)")} AS since FROM run_events WHERE ${HERE} AND Run IN (SELECT toUInt64(arrayJoin({runs:Array(String)}))) GROUP BY Run HAVING ${IS_OPEN} LIMIT 500000`, recent - LOOK_BACK, recent, [...found]);
  });
  // Most of them had only just begun. The few that are old are the only ones looked for in all the days before.
  const near = recent - HALF_DAY / 2;
  const old = left.filter(({ since }) => since < near);
  const LIVE = `${WEEK} AND Timestamp >= toDateTime64({recent:String}, 3)`;
  const NEAR = `${WEEK} AND Timestamp >= toDateTime64({near:String}, 3) AND Timestamp < toDateTime64({recent:String}, 3) AND Run IN (SELECT run FROM left_open)`;
  const OLD = `${WEEK} AND Timestamp < toDateTime64({near:String}, 3) AND Run IN (SELECT run FROM old_open)`;
  return {
    before: [...withPlanned, "left_open AS (SELECT toUInt64(arrayJoin({left:Array(String)})) AS run)", "old_open AS (SELECT toUInt64(arrayJoin({old:Array(String)})) AS run)"],
    from: (columns, only, ofOlder = only) => all(columns, [LIVE + only, ...(left.length ? [NEAR + ofOlder] : []), ...(old.length ? [OLD + ofOlder] : [])], ofOlder),
    open: `SELECT Run FROM run_events WHERE ${LIVE} GROUP BY Run HAVING ${IS_OPEN}${left.length ? " UNION ALL SELECT run FROM left_open" : ""}${andPlanned}`,
    lately: LIVE,
    params: { ...plannedRuns, recent: dt(recent), near: dt(near), left: left.map(({ run }) => run), old: old.map(({ run }) => run) },
    weekly,
  };
}

type Did = "recorded" | "started" | "ended";
type Group = { kind: string; state: "waiting" | "scheduled" | "started" | "held"; n: number; oldest: number; first: string[]; tried: number; triedSince: number };
type Row = Omit<OpenRun, "state" | "next" | "heldBy"> & { did: Did; due: number; early: number };
/** How many there are in a queue, all of them. `running` has those that are held. `oldest` is when the first of those that wait began to. `behind`: those that a switch holds, and are not in the others. `putOff`: those of `scheduled` that were tried already, and when the first of them entered its queue. */
export type Depth = { waiting: number; scheduled: number; running: number; oldest: number; behind: number; putOff: number; putOffSince: number };
const EMPTY: Depth = { waiting: 0, scheduled: 0, running: 0, oldest: 0, behind: 0, putOff: 0, putOffSince: Infinity };
export type OpenWork = { runs: OpenRun[]; depths: ReadonlyMap<string, Depth>; /** Vigie heard of none: the application says so. */ byApp?: true };
type Which = { kind?: string; /** What an id or a key holds, or whose they are. */ find?: string; accounts?: string[]; /** Some of them by their id. */ ids?: string[]; most?: number; /** Those a caller read already. A worker that is gone for longer and still holds a run is added. */ life?: Map<string, Life> | Promise<Map<string, Life>> };

/**
 * How far each queue is: when what it took last had entered it, or when it last ended something. Asked for all of them:
 * half of the parts of a page need it at the same moment, and the same question is sent once.
 */
async function turnsOf(scope: Scope, { lately, params: { recent } }: Said): Promise<Params> {
  const taken = `(SELECT groupArrayArray(last) FROM (SELECT arrayMap(one -> one.2, groupArraySorted(${LAST_TAKEN})((-Place, Run))) AS last FROM run_events WHERE ${lately} AND Said != 'recorded' GROUP BY TaskKind)) AS taken_last`;
  const turns = await query<{ kind: string; at: string }>(
    `WITH ${taken} SELECT kind, toString(max(taken) > 0 ? max(taken) : max(over)) AS at FROM (
      SELECT TaskKind AS kind, toInt64(0) AS taken, toInt64(toUnixTimestamp(max(Minute))) * 1000 AS over FROM task_1m WHERE ${WEEK.replaceAll("Timestamp", "Minute")} GROUP BY kind
      UNION ALL SELECT kind, toInt64(quantileExact(0.5)(entered)) AS taken, toInt64(0) AS over FROM (
        SELECT argMax(TaskKind, Place) AS kind, intDiv(min(Place), 4000) AS entered FROM run_events WHERE ${WEEK} AND Run IN (SELECT arrayJoin(taken_last)) GROUP BY Run
      ) GROUP BY kind
    ) GROUP BY kind`,
    { params: { ...paramsAt(scope), recent } },
  );
  return { queues: turns.map(({ kind }) => kind), turns: turns.map(({ at }) => at) };
}

/** Two tries can end in the same millisecond. The one that went through is the later: nothing is tried again after it. */
const ENDED_AT = "(Place, Outcome = 'succeeded')";
const DUE = "toUnixTimestamp64Milli(parseDateTime64BestEffortOrZero(RunAt, 3))";
/** The last thing said of it is that it was too early. When it comes back at an hour that it said, it is planned until then, as one that was written down for later: it is not late, and holds up nobody. */
const NOT_YET = "argMax(Said = 'ended' AND Outcome = 'skipped', Place)";
/** A try of it ended. What a person did to it by hand ends with one of these two, and is no try. */
const TRIED = "Said = 'ended' AND Reason NOT IN ('REQUEUED', 'RUN_NOW')";
/** What the rule below asks of a run: the last thing said about it, and the last thing that ended it. */
const OF_RUN = `argMax(TaskKind, Place) AS kind, argMax(Said, Place) AS did, intDiv(max(Place), 4000) AS last, argMax(${DUE}, Place) AS due, max(Place) AS top, maxIf(Place, Settled) AS over, ${NOT_YET} AS early`;
/**
 * Where a run stands. This is the only place that says it: the lists, the figures, the page of a run and what an agent reads
 * all ask this.
 *
 * over: the last thing said about it ended it. Or its queue went on without it since, and it is where it last ended.
 * open: it waits or runs, and its queue has not passed it by.
 * held: its queue has passed it by, and it never ended.
 */
const STANDS = `multiIf(over = top, 'over', kind != '' AND greatest(last, due) >= {now:Int64} - ${LOOK_BACK} AND greatest(last, due) >= transform(toString(kind), {queues:Array(String)}, arrayMap(at -> toInt64(at), {turns:Array(String)}), toInt64(0)) - if(did = 'started', ${DAY}, ${PASSED_BY}), 'open', over > 0, 'over', due > {now:Int64}, 'open', 'held')`;

type Told = { kind: string; did: Did; last: number; due: number; stands: "over" | "open" | "held"; worker: string; early: number };
/** An open run in one word. A worker that took it and is silent holds it. */
const openAs = ({ did, due, stands, worker, early }: Pick<Told, "did" | "due" | "stands" | "worker" | "early">, life: ReadonlyMap<string, Life>, now: number): Pick<OpenRun, "state" | "passed"> => {
  if (stands === "held") return { state: "held", passed: true };
  if (did === "started") return { state: heldBy(life.get(worker), now) ? "held" : "running" };
  return { state: (did === "recorded" || early) && due > now ? "scheduled" : "waiting" };
};

/** The same rule for some runs by their id, whenever they last ended. Those of which nothing is left are not in the answer. */
export async function standsOf(scope: Scope, ids: readonly string[], life?: Map<string, Life>) {
  const said = await saidOf(scope);
  const rows = await query<Told & { id: string; how: string; failed: number }>(
    `SELECT any(TaskId) AS id, ${OF_RUN}, ${STANDS} AS stands, argMaxIf(toString(Outcome), ${ENDED_AT}, Settled) AS how, argMaxIf(Failed, ${ENDED_AT}, Settled) AS failed, argMax(Worker, Place) AS worker
    FROM run_events WHERE Environment = {env:String} AND Timestamp <= toDateTime64({to:String}, 3) AND Run IN (SELECT cityHash64(arrayJoin({ids:Array(String)}))) GROUP BY Run`,
    { params: { ...paramsAt(scope), ...(await turnsOf(scope, said)), ids: [...ids] } },
  );
  const taken = rows.filter(({ did, stands }) => did === "started" && stands === "open");
  const signs = taken.length ? (life ?? (await workerLife(scope))) : new Map<string, Life>();
  await longGone(scope, signs, taken);
  const off = holding(await switchesAt(scope.env, scope.to));
  return rows.map((row) => ({ ...row, last: Number(row.last), open: row.stands === "over" ? null : row.did !== "started" && off.has(row.kind) ? { state: "scheduled" as const, passed: undefined, heldBy: off.get(row.kind)!.key } : { ...openAs({ ...row, due: Number(row.due) }, signs, scope.to), heldBy: "" } }));
}

/**
 * What comes after a run went through, when nobody put it back: a worker takes it, or it ends again. The app gives every run
 * of that job the same id, as a schedule that is one row of its table for years, and each of them went through.
 */
const RUNS_AGAIN = "Said = 'started' OR (Said = 'ended' AND Settled AND Outcome != 'skipped')";
/**
 * For a row of `logs` that ended a run: that is where the run stands. It is not when the run ended once more since, or waits
 * or runs again. So a run is in one list, and once. The store decides it, however many runs it is about.
 */
export async function stillThere(scope: Scope, /** Only of those that failed is asked. */ failed = false): Promise<{ sql: string; params: Params }> {
  const said = await saidOf(scope);
  // Just after an upgrade nobody knows yet which of the older ones went through in the end: those days are left out, as the frame says.
  const counted = uncounted.jobs ? ` AND Timestamp >= toDateTime64('${uncounted.jobs}', 3)` : "";
  const few = said.weekly * Math.max(1, (scope.to - scope.from) / LOOK_BACK) <= FEW;
  // It can be something else only for a run that ended more than once, or that is not over. Looking at all the runs of a month would take more memory than a small store has: past a million events, one that went through twice counts twice, and one that went through and was then cancelled without a failure still counts.
  const among = failed
    ? `SELECT Run FROM run_events WHERE ${PERIOD} AND Failed`
    : `SELECT Run FROM run_events WHERE ${PERIOD} AND Settled${few ? "" : " AND Outcome = 'failed'"} GROUP BY Run HAVING count() > 1 OR max(Outcome = 'failed') = 1 UNION ALL ${said.open}`;
  return {
    // What ended it before the last time does not count, nor the last time when it is open again.
    sql: `(cityHash64(TaskId), toUnixTimestamp64Micro(toDateTime64(Timestamp, 6)) * 8 + 4 + (Outcome = 'succeeded')) NOT IN (
      ${failed ? "" : withParts(said)}SELECT Run, if(Settled, At, over) AS at FROM (
        SELECT *, max(if(IsWhole, At, 0)) OVER (PARTITION BY Run) AS whole FROM (
          SELECT Run, Place * 2 + (Settled AND Outcome = 'succeeded') AS At, Settled, TaskKind AS kind, Said AS did, intDiv(Place, 4000) AS last, ${DUE} AS due, max(At) OVER of_run AS top, max(if(Settled, At, 0)) OVER of_run AS over,
            Settled AND Outcome = 'succeeded' AND leadInFrame(${RUNS_AGAIN}, 1, 0) OVER (PARTITION BY Run ORDER BY At ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING) AS IsWhole
          FROM run_events WHERE ${PERIOD} AND Run IN (${among}) WINDOW of_run AS (PARTITION BY Run)
        )
      ) WHERE if(Settled, At < over AND NOT IsWhole, over > 0 AND At = top AND whole != over AND ${STANDS} != 'over'))${counted}`,
    params: { ...paramsAt(scope), ...said.params, ...(await turnsOf(scope, said)), from: dt(scope.from) },
  };
}
const withParts = ({ before }: Said) => (before.length ? `WITH ${before.join(", ")} ` : "");

/** It was tried, and is tried again at an hour that is not there yet. */
const isPutOff = ({ state, tries, heldBy: by }: Pick<OpenRun, "state" | "tries" | "heldBy">) => state === "scheduled" && tries > 0 && !by;

/** What is open in each queue: counted whole, and the first of each. */
export async function openWork(scope: Scope, which: Which = {}): Promise<OpenWork> {
  const { kind, find = "", accounts = [], ids = [], life, most = kind || find || ids.length ? MOST : MOST_OF_EACH } = which;
  const said = await saidOf(scope);
  const { from, open: notOver, params: more } = said;
  const params = { ...paramsAt(scope), ...more, ...(await turnsOf(scope, said)), kind, find, accounts, ids };
  const found = find || ids.length ? ` AND Run IN (SELECT Run FROM ${from("Run", " AND (TaskId IN {ids:Array(String)} OR AccountId IN {accounts:Array(String)} OR ({find:String} != '' AND (positionCaseInsensitive(TaskId, {find:String}) > 0 OR positionCaseInsensitive(TaskKey, {find:String}) > 0 OR positionCaseInsensitive(toString(TaskKind), {find:String}) > 0)))")})` : "";
  const groups = (await query<Group>(
    `${withParts(said)}SELECT kind, multiIf(stands = 'held', 'held', did = 'started', 'started', (did = 'recorded' OR early) AND due > {now:Int64}, 'scheduled', 'waiting') AS state, count() AS n, min(since) AS oldest, countIf(tries > 0) AS tried, minIf(entered, tries > 0) AS triedSince, arrayMap(one -> toString(one.2), groupArraySorted(${most})((since, Run))) AS first
    FROM (
      SELECT *, ${STANDS} AS stands, multiIf(did = 'started', last, did = 'recorded' OR early, greatest(entered, due), entered) AS since
      FROM (SELECT Run, ${OF_RUN}, intDiv(${ENTERED}, 4000) AS entered, countIf(${TRIED}) AS tries FROM ${from("Run, TaskKind, Said, Place, Settled, RunAt, Outcome, Reason", ` AND Run IN (${notOver})${found}`, found)} GROUP BY Run HAVING over < top)
      WHERE stands != 'over' AND kind != ''${kind ? " AND kind = {kind:String}" : ""}
    ) GROUP BY kind, state`,
    { params },
  )).map((group) => ({ ...group, n: Number(group.n), tried: Number(group.tried) }));
  const passed = new Set(groups.flatMap(({ state, first }) => (state === "held" ? first : [])));
  const [over, rows, signs] = groups.length ? await Promise.all([
    overBefore(scope, [...passed]),
    query<Known>(
      `${withParts(said)}SELECT toString(Run) AS run, any(TaskId) AS id, argMax(TaskKind, Place) AS kind, max(TaskKey) AS key, max(Subject) AS subject, max(AccountId) AS accountId, intDiv(${ENTERED}, 4000) AS since, intDiv(min(Place), 4000) AS first, maxIf(Place, Settled) > 0 AS settled, toUInt32(countIf(${TRIED})) AS tries, toUInt32(countIf(${TRIED} AND Outcome = 'skipped')) AS putOff,
        argMax(Said, Place) AS did, ${NOT_YET} AS early, argMax(${DUE}, Place) AS due, intDiv(max(Place), 4000) AS started, argMax(Worker, Place) AS worker, argMaxIf(Reason, Place, Said = 'ended') AS code, argMax(TraceId, Place) AS traceId
      FROM ${from("*", " AND Run IN (SELECT toUInt64(arrayJoin({runs:Array(String)})))")} GROUP BY Run ORDER BY since, id`,
      { params: { ...paramsAt(scope), ...more, runs: groups.flatMap(({ first }) => first) } },
    ),
    life ?? workerLife(scope),
  ]) : [new Set<string>(), [], new Map<string, Life>()];
  const open = await sinceFirst(scope, rows.filter(({ run }) => !over.has(run)));
  if (!open.length) return behindSwitches(await fromApp(scope, which), await switchesAt(scope.env, scope.to));
  const depths = new Map<string, Depth>();
  for (const { kind: of, state, first, oldest, tried, triedSince, ...group } of groups) {
    const n = group.n - first.filter((run) => over.has(run)).length;
    if (!n) continue;
    const depth = depths.get(of) ?? EMPTY;
    depths.set(of, state === "started" || state === "held" ? { ...depth, running: depth.running + n } : { ...depth, [state]: n, ...(state === "waiting" && { oldest: Number(oldest) }), ...(state === "scheduled" && tried && { putOff: tried, putOffSince: Number(triedSince) }) });
  }
  await longGone(scope, signs, open.filter(({ did, run }) => did === "started" && !passed.has(run)));
  const runs = open.map(({ run: one, did, due: next, early, first: _, settled: __, ...run }): OpenRun => {
    const taken = did === "started";
    const stands = openAs({ did, early, due: next, worker: run.worker, stands: passed.has(one) ? "held" : "open" }, signs, scope.to);
    // A run that was asked for later only waits from then on, and one that nobody took again is held since it could have been.
    return { ...run, ...stands, heldBy: "", next, started: taken ? run.started : 0, worker: taken ? run.worker : "", since: stands.passed ? Math.max(run.started, next) : stands.state === "waiting" && (did === "recorded" || early) ? Math.max(run.since, next) : run.since };
  });
  for (const [of, here] of Map.groupBy(runs.filter(({ state }) => state === "waiting"), (run) => run.kind)) {
    const depth = depths.get(of)!;
    depths.set(of, { ...depth, oldest: Math.min(depth.oldest, ...here.map((run) => run.since)) });
  }
  // Those that were put off for longer than was read say so themselves.
  for (const [of, here] of Map.groupBy(runs.filter(isPutOff), (run) => run.kind)) {
    const depth = depths.get(of)!;
    depths.set(of, { ...depth, putOffSince: Math.min(depth.putOffSince, ...here.map((run) => run.since)) });
  }
  return behindSwitches(corrected({ runs, depths }, scope), await switchesAt(scope.env, scope.to));
}

/**
 * A run can be put off for longer than these days look back: its page says since when and how often, and so does each list.
 * One that went through in these days is as they say. The others are asked of what is kept by run whether they are older, and
 * only those that are, of the logs. When the store has no time for it, the lists say what these days do.
 */
const MOST_OLDER = 5000;
const SOON = 5;
type Known = Row & { run: string; /** When it was first heard of here, and whether a try ended it since. */ first: number; settled: number };
async function sinceFirst({ env, to }: Scope, runs: Known[]): Promise<Known[]> {
  const asked = runs.filter(({ tries, settled }) => tries && !settled).slice(0, MOST_OLDER);
  if (!asked.length) return runs;
  const older = await keep(`older ${env} ${JSON.stringify(asked.map(({ run, first }) => [run, first]))}`, KEPT, async () => {
    const rows = await query<{ run: string }>("SELECT DISTINCT toString(Run) AS run FROM run_events WHERE Environment = {env:String} AND Timestamp < toDateTime64({week:String}, 3) AND Run IN (SELECT toUInt64(arrayJoin({runs:Array(String)})))", { params: { env, week: dt(to - LOOK_BACK), runs: asked.map(({ run }) => run) }, timeout: SOON });
    const known = new Set(rows.map(({ run }) => run));
    return olderOf(env, asked.filter(({ run }) => known.has(run)).map(({ id, first }) => ({ id, before: first })), SOON);
  }).catch(() => new Map<string, Older>());
  return runs.map((run) => {
    const before = older.get(run.id);
    return before ? { ...run, since: run.since > run.first ? run.since : before.began, tries: run.tries + before.tries, putOff: run.putOff + before.putOff } : run;
  });
}

/**
 * What a switch holds is not late, whoever asks: it waits for a person, or for the end of the switch. Nor is its queue
 * further than it: nobody takes from that queue. Once the switch lets it go, it waits since then.
 */
function behindSwitches({ runs, depths, ...work }: OpenWork, switches: readonly Switch[]): OpenWork {
  const [off, since] = [holding(switches), letGo(switches)];
  if (!off.size && !since.size) return { ...work, runs, depths };
  const passed = new Map([...Map.groupBy(runs.filter((run) => run.passed && !run.started), ({ kind }) => kind)].map(([kind, here]) => [kind, here.length]));
  return {
    ...work,
    runs: runs.map((run) => {
      const { passed: _, ...left } = run;
      if (off.has(run.kind) && !run.started) return { ...left, state: "scheduled", heldBy: off.get(run.kind)!.key };
      return run.state === "waiting" && since.has(run.kind) ? { ...run, since: Math.max(run.since, since.get(run.kind)!) } : run;
    }),
    depths: new Map([...depths].map(([kind, depth]) => {
      const late = passed.get(kind) ?? 0;
      return [kind, off.has(kind) ? { ...depth, waiting: 0, scheduled: 0, putOff: 0, running: depth.running - late, behind: depth.waiting + depth.scheduled + late } : { ...depth, oldest: Math.max(depth.oldest, since.get(kind) ?? 0) }];
    })),
  };
}

/** What an app sent before it counted may still be on its way. */
const [COUNTED_LATELY, ON_ITS_WAY] = [5 * 60_000, 10_000];
/**
 * A worker that is killed takes the last seconds of what it had to say with it, and a run it had ended looks open for ever.
 * An app that counts its queue knows better: when it has none left, those from before it counted are over.
 */
function corrected({ runs, depths }: OpenWork, { env, to }: Scope): OpenWork {
  const { kinds, at } = standsIn(env);
  const counts = new Map(kinds.filter(({ kind }) => Math.abs(to - at.get(kind)!) < COUNTED_LATELY).map((one) => [one.kind, one]));
  if (!counts.size) return { runs, depths };
  const over = new Set<OpenRun>();
  for (const [kind, here] of Map.groupBy(runs, (run) => run.kind)) {
    const count = counts.get(kind);
    if (!count) continue;
    const before = at.get(kind)! - ON_ITS_WAY;
    if (!count.due && !count.scheduled && !count.held) for (const run of here) if (!run.started && Math.max(run.since, run.next) < before) over.add(run);
    // Those that a silent worker is said to have are over when the app only counts the others.
    const [silent, alive] = [here.filter(({ state, started }) => state === "held" && started && started < before), here.filter(({ state }) => state === "running").length];
    for (const run of silent.toSorted((a, b) => a.started - b.started).slice(0, Math.max(0, silent.length - Math.max(0, count.running - alive)))) over.add(run);
  }
  if (!over.size) return { runs, depths };
  const [left, still] = [new Map(depths), runs.filter((run) => !over.has(run))];
  for (const run of over) {
    const { kind, state } = run;
    const depth = left.get(kind)!;
    const of = state === "held" || state === "running" ? "running" : state;
    left.set(kind, { ...depth, [of]: Math.max(0, depth[of] - 1), ...(isPutOff(run) && { putOff: Math.max(0, depth.putOff - 1) }), ...(of === "waiting" && { oldest: Math.min(to, ...still.filter((run) => run.kind === kind && run.state === "waiting").map(({ since }) => since)) }) });
  }
  return { runs: still, depths: left };
}

/** Of those that never ended in what was read, some ended before it: that is where they stand. */
async function overBefore({ env, to }: Scope, runs: string[]) {
  if (!runs.length) return new Set<string>();
  const rows = await query<{ run: string }>("SELECT DISTINCT toString(Run) AS run FROM run_events WHERE Environment = {env:String} AND Timestamp <= toDateTime64({to:String}, 3) AND Settled AND Run IN (SELECT toUInt64(arrayJoin({runs:Array(String)})))", { params: { env, to: dt(to), runs } });
  return new Set(rows.map(({ run }) => run));
}

export const openRuns = async (scope: Scope, which?: Which): Promise<OpenRun[]> => (await openWork(scope, which)).runs;

/** An app that says nothing about its queue may still let Vigie read it. What Vigie heard of is where Vigie says. */
async function fromApp(scope: Scope, { kind, find = "", accounts = [], ids = [], life }: Which): Promise<OpenWork> {
  const none: OpenWork = { runs: [], depths: new Map() };
  if (!appDb() || scope.env !== config.mainEnvironment) return none;
  // Part of a list is never more than the list: when anything else is open, none of these are in it.
  if ((kind || find || ids.length) && !(await openWork(scope, { life })).byApp) return none;
  const words = find.toLowerCase();
  const pending = (await pendingFromApp(kind, 500)).filter((run) => !(find || ids.length) || ids.includes(run.id) || accounts.includes(run.accountId) || (words && [run.id, run.key, run.kind].some((text) => text.toLowerCase().includes(words))));
  if (!pending.length) return none;
  const heard = new Set((await query<{ id: string }>("SELECT DISTINCT TaskId AS id FROM run_events WHERE Environment = {env:String} AND Run IN (SELECT cityHash64(arrayJoin({ids:Array(String)})))", { params: { env: scope.env, ids: pending.map(({ id }) => id) } })).map(({ id }) => id));
  const runs = pending.filter(({ id }) => !heard.has(id)).map((run): OpenRun => ({ id: run.id, kind: run.kind, key: run.key, subject: run.key, accountId: run.accountId, state: run.state === "RUNNING" ? "running" : run.state === "SCHEDULED" ? "scheduled" : "waiting", since: run.last, tries: run.attempts, putOff: 0, next: run.state === "SCHEDULED" ? run.last : 0, started: run.state === "RUNNING" ? run.last : 0, worker: run.worker, code: run.code, traceId: run.traceId, heldBy: "" }));
  const depths = new Map([...Map.groupBy(runs, (run) => run.kind)].map(([of, all]): [string, Depth] => {
    const waits = all.filter(({ state }) => state === "waiting");
    const again = all.filter(isPutOff);
    return [of, { behind: 0, putOff: again.length, putOffSince: Math.min(...again.map(({ since }) => since), Infinity), waiting: waits.length, scheduled: all.filter(({ state }) => state === "scheduled").length, running: all.filter(({ state }) => state === "running").length, oldest: Math.min(...waits.map(({ since }) => since), Infinity) }];
  }));
  return { runs, depths, byApp: true };
}

/** `instance` is the process it is in. An outbox gives its workers names of their own; elsewhere the two are the same. */
export type Life = { worker: string; instance: string; first: number; last: number };
/** Adds the workers that said nothing for a day and still have one of these runs: they are not alive, they hold it. */
export async function longGone(scope: Scope, life: Map<string, Life>, taken: readonly { worker: string }[]) {
  const workers = [...new Set(taken.map(({ worker }) => worker).filter((worker) => worker && !life.has(worker)))];
  if (!workers.length) return;
  const rows = await query<Life>(`SELECT Worker AS worker, worker AS instance, ${ms("min(Timestamp)")} AS first, ${ms("max(Timestamp)")} AS last FROM run_events WHERE ${WEEK} AND Worker IN {workers:Array(String)} GROUP BY worker HAVING max(Timestamp) < toDateTime64({day:String}, 3)`, { params: { ...paramsAt(scope), workers } });
  for (const row of rows) life.set(row.worker, row);
}

/**
 * When each worker last said something in a day: a run, a line of log or a metric. An idle worker still sends metrics, but
 * its process sends them, and may have a name of its own. They are signs of the last worker heard there.
 */
export async function workerLife(scope: Scope): Promise<Map<string, Life>> {
  // A worker that was lost is named by the one that took its run back: that is no sign of it.
  const rows = await query<Life & { works: number }>(
    `SELECT worker, instance, ${ms("min(first)")} AS first, ${ms("max(last)")} AS last, max(works) AS works FROM (
      SELECT if(LogAttributes['workerId'] != '', LogAttributes['workerId'], toString(InstanceId)) AS worker, toString(InstanceId) AS instance, min(Timestamp) AS first, max(Timestamp) AS last, max(TaskId != '') AS works
      FROM logs WHERE ${LAST_DAY} AND InstanceId != '' AND LogAttributes['taskOutcome.code'] != 'LEASE_LOST' GROUP BY worker, instance
      UNION ALL
      SELECT Attributes['service.instance.id'] AS worker, worker AS instance, min(TimeUnix), max(TimeUnix), 0 FROM metrics_gauge WHERE ${LAST_DAY.replaceAll("Timestamp", "TimeUnix")} AND worker != '' GROUP BY worker
    ) GROUP BY worker, instance`,
    { params: paramsAt(scope) },
  );
  const life = new Map<string, Life>();
  const names = new Set(rows.filter(({ works }) => works).map(({ worker }) => worker));
  const heard = ({ worker, instance, first, last }: Life) => {
    const known = life.get(worker);
    life.set(worker, { worker, instance, first: Math.min(first, known?.first ?? first), last: Math.max(last, known?.last ?? 0) });
  };
  for (const here of Map.groupBy(rows, ({ instance }) => instance).values()) {
    const own = here.find(({ worker, instance }) => worker === instance);
    const named = here.filter((row) => row !== own).toSorted((a, b) => a.last - b.last);
    named.forEach(heard);
    const newest = named.at(-1);
    if (own && (newest || names.has(own.worker))) heard(newest ? { ...newest, last: own.last } : own);
  }
  return life;
}
export { SILENT };
