import type { Process } from "../../sdk/v1.ts";
import { limitOf, type Slots, stagesOf, walk, type Road, type StepSeen } from "../answers/road.ts";
import { GOES_ON } from "../answers/tries.ts";
import { accountsLike, appDb } from "../lib/appdb.ts";
import { query, type Params } from "../lib/clickhouse.ts";
import { DAY } from "./clock.ts";
import { dt, scopeParams, type Scope } from "./http.ts";
import { leftBehind } from "./left-behind.ts";
import { LOOK_BACK, type OpenRun } from "./open-runs.ts";
import { resolveAliases } from "./processes.ts";

/**
 * The things of a process, such as its orders. Nearly all of them went straight through: each step was tried once, and
 * worked. The store counts those, however many there are. The others come here one by one, each with where it is.
 */
export type Thing = { key: string; account: string; seen: Map<string, StepSeen>; open: Map<string, OpenRun>; road: Road };
/** What one step did for one thing, and whose it is. */
export type StepOf = { key: string; kind: string; account: string; seen: StepSeen };
/** How many of something in each slot. */
type PerSlot = [slots: number[], counts: number[]];
export type Straight = {
  count: number;
  /** How long each took, in ms. */
  took: number[];
  finished: PerSlot;
  /** How many more there are than in the slot before. */
  underWay: PerSlot; late: PerSlot;
  /** Through each step, in the order of the process, and in which slots. */
  through: number[]; passed: PerSlot;
  /** Those that were looked for, the newest first. */
  found: [ended: number, key: string, account: string][];
};
/** So many slots at most in a chart: a step and its slot are one number. */
const WIDE = 10_000;
/** The slots of one step, out of `passed`. */
export const slotsOf = ([places, counts]: PerSlot, step: number): PerSlot => { const here = places.map((place, i) => [place, counts[i]!] as const).filter(([place]) => Math.floor(place / WIDE) === step); return [here.map(([place]) => place % WIDE), here.map(([, n]) => n)]; };

/** Tries followed at once. So many take 50 MB of the store, and a small one has five times that for all its questions. */
const AT_ONCE = 100_000;
const MOST_FOUND = 500;
const MS = (moment: string) => `toUnixTimestamp64Milli(toDateTime64(${moment}, 3))`;
const KEY = "if(LogAttributes['task.subject.id'] != '', LogAttributes['task.subject.id'], LogAttributes['task.key'])";
const TRIES = `FROM logs WHERE Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND Kind = 'task' AND TaskKind IN {kinds:Array(String)} AND ${KEY} != ''
  AND ({prefix:String} = '' OR startsWith(LogAttributes['task.key'], {prefix:String}))`;
const [DONE, SKIPPED, FAILED] = [1, 2, 4];
/**
 * Its last run decides for a step: the same thing may come back, and one that worked after a run that gave up is fine. Of
 * its tries the last that ended it decides, or the last one: a run that was put back and that nothing shows as open is
 * where it last ended. All tries of a step are one list: a state for each figure took four times the memory.
 */
const STEPS = `SELECT ${KEY} AS key, toString(TaskKind) AS kind, any(AccountId) AS account,
    arraySort(try -> try.1, groupArray((Timestamp, TaskId, toInt64(DurationMs), toString(Outcome), toString(LogAttributes['taskOutcome.type']), if(LogAttributes['taskOutcome.code'] != '', LogAttributes['taskOutcome.code'], LogAttributes['taskOutcome.reason'])))) AS tries,
    arrayFilter(try -> try.2 = tries[-1].2, tries) AS its, arraySort(try -> (try.5 NOT IN (${GOES_ON.map((type) => `'${type}'`).join(", ")}), try.1), its)[-1] AS decides, arrayExists(try -> try.4 = 'succeeded', its) AS worked,
    ${MS("its[1].1")} - its[1].3 AS first, ${MS("its[-1].1")} AS last, multiIf(worked, ${DONE}, decides.5 IN ('SKIP', 'SKIPPED'), ${SKIPPED}, 0) + if(NOT worked AND decides.4 = 'failed', ${FAILED}, 0) AS did, its[1].2 AS run, its[-1].6 AS code
  ${TRIES} AND key IN (SELECT arrayJoin({keys:Array(String)})) GROUP BY key, kind`;
type Row = { key: string; kind: string; account: string; first: number; last: number; did: number; run: string; code: string };

/** After every moment there is. */
const NEVER = 9_000_000_000_000_000;
const list = (parts: readonly string[]) => `[${parts.join(", ")}]`;
/** The same as `walk` says of a thing whose every step was tried once and worked: `things.test.ts` holds the two together. */
function straightSql(process: Process, joins: boolean, looked: boolean) {
  const stages = stagesOf(process);
  const steps = stages.flatMap((stage, at) => stage.map((step) => ({ step, at }))).map((one, i) => ({ ...one, n: i + 1, first: `first${i + 1}`, last: `last${i + 1}` }));
  const inStage = (at: number) => steps.filter((one) => one.at === at);
  // A step that is there twice, or the sixty-third, has no number of its own: such a process is walked whole.
  const numbered = steps.length < 63 && new Set(steps.map(({ step }) => step.kind)).size === steps.length;
  // After the last stage it reached no step has to come.
  const isOver = !numbered ? "0" : joins ? `multiIf(${stages.map((_, i) => stages.length - 1 - i).flatMap((at) => [inStage(at).map(({ last }) => `${last} > 0`).join(" OR "), stages[at + 1]?.some(({ optional }) => !optional) ? "0" : "1"]).join(", ")}, 0)` : "1";
  const slot = (moment: string) => `toInt32(floor((${moment} - {start:Int64}) / {step:Int64}))`;
  const edge = (moment: string) => `toInt32(greatest(0, least({count:Int64}, toInt64(ceil((${moment} - {start:Int64}) / {step:Int64})))))`;
  const came = ({ at, first }: (typeof steps)[number]) => `least(${first}, arrayMax(${list(["began", ...steps.filter((one) => one.at < at).map(({ last }) => last)])}))`;
  const lates = steps.flatMap((one) => { const limit = limitOf(one.step); return limit ? [{ from: edge(`${came(one)} + ${limit}`), to: edge(one.last), is: `${one.last} > 0 AND ${one.last} - ${came(one)} > ${limit}` }] : []; });
  const NONE = "([]::Array(Int32), []::Array(Int64))";
  const counts = "straight AND ended >= {since:Int64}";
  return `SELECT groupArrayIf((key, n), NOT straight) AS others, countIf(${counts}) AS count, groupArrayIf(ended - began, ${counts} AND ended > began) AS took,
      sumMapIf([${slot("ended")}], [toInt64(1)], ${counts}) AS finished, sumMapIf([${edge("began")}, ${edge("ended")}], [toInt64(1), toInt64(-1)], ${counts} AND ${edge("ended")} > ${edge("began")}) AS underWay,
      ${lates.length ? `sumMapIf(arrayConcat(${lates.map(({ from, to, is }) => `if(${is} AND ${to} > ${from}, [${from}, ${to}], [])`).join(", ")}), arrayConcat(${lates.map(({ from, to, is }) => `if(${is} AND ${to} > ${from}, [toInt64(1), toInt64(-1)], [])`).join(", ")}), ${counts})` : NONE} AS late,
      sumForEachIf(${list(steps.map(({ last }) => `toUInt64(${last} > 0)`))}, ${counts}) AS through,
      sumMapIf(arrayFilter(place -> place >= 0, ${list(steps.map(({ last, n }) => `if(${last} > 0 AND ${slot(last)} BETWEEN 0 AND {count:Int64} - 1, ${(n - 1) * WIDE} + ${slot(last)}, -1)`))} AS places), arrayMap(place -> toInt64(1), arrayFilter(place -> place >= 0, places)), ${counts}) AS passed,
      ${looked ? `arrayMap(one -> (-one.1, one.2, one.3), groupArraySortedIf(${MOST_FOUND})((-ended, key, account), straight AND (multiSearchAnyCaseInsensitiveUTF8(key, {words:Array(String)}) OR account IN {accounts:Array(String)})))` : "[]"} AS found
    FROM (SELECT *, arrayMin(${list(steps.map(({ first, last }) => `if(${last} = 0, ${NEVER}, ${first})`))}) AS began, arrayMax(${list(steps.map(({ last }) => last))}) AS ended, arrayMax(${list(inStage(0).map(({ first }) => first))}) AS again,
        fine AND bitCount(did) = n AND ${isOver} AND ${steps.map(({ last }) => `(${last} = 0 OR ${last} >= again)`).join(" AND ")} AND key NOT IN (SELECT arrayJoin({busy:Array(String)})) AS straight
      FROM (SELECT key, count() AS n, min(ok) AS fine, groupBitOr(bitShiftLeft(toUInt64(1), kind)) AS did, ${steps.map(({ n, first, last }) => `minIf(at - took, kind = ${n}) AS ${first}, maxIf(at, kind = ${n}) AS ${last}`).join(", ")}${looked ? ", any(who) AS account" : ""}
        FROM (SELECT ${KEY} AS key, indexOf({kinds:Array(String)}, toString(TaskKind)) AS kind, ${MS("Timestamp")} AS at, toInt64(DurationMs) AS took, Outcome = 'succeeded' AS ok${looked ? ", AccountId AS who" : ""} ${TRIES}) GROUP BY key))`;
}

type Tried = [key: string, tries: number];
type Same = ReadonlyMap<string, string>;
export const kindsOf = (process: Process) => stagesOf(process).flat().map(({ kind }) => kind);
const mine = (process: Process, open: readonly OpenRun[]) => { const kinds = new Set(kindsOf(process)); return open.filter((run) => run.subject && kinds.has(run.kind) && run.key.startsWith(process.keyPrefix ?? "")); };
const paramsFor = (process: Process, scope: Scope): Params => ({ ...scopeParams(scope), kinds: kindsOf(process), prefix: process.keyPrefix ?? "" });
/** Without the app's database, two ids of one thing stay apart, so a step that is missing proves nothing. */
const joinsOf = (process: Process) => !process.aliases?.length || Boolean(appDb());
/** Which of the ids that the app wrote mean another one. */
async function sameIn({ aliases }: Process, params: Params, only = ""): Promise<Same> {
  if (!aliases?.length) return new Map();
  return resolveAliases(aliases, await query<{ subjectType: string; id: string }>(`SELECT DISTINCT toString(LogAttributes['task.subject.type']) AS subjectType, ${KEY} AS id ${TRIES} AND subjectType IN {types:Array(String)}${only}`, { params: { ...params, types: aliases.map(({ subjectType }) => subjectType) } }));
}

/** These things, each whole, and those of `left` that did nothing in the period. */
async function* followedOneByOne(process: Process, scope: Scope, params: Params, { keys, open, left = [], same }: { keys: readonly Tried[]; open: readonly OpenRun[]; left?: readonly StepOf[]; same: Same }): AsyncGenerator<Thing[]> {
  const [stages, joins] = [stagesOf(process), joinsOf(process)];
  const idOf = (key: string) => same.get(key) ?? key;
  const [waits, old] = [Map.groupBy(open, ({ subject }) => idOf(subject)), Map.groupBy(left, ({ key }) => key)];
  const together = (steps: readonly StepOf[], runs: readonly OpenRun[]) => {
    const things = new Map<string, Omit<Thing, "road">>();
    const thing = (key: string, account: string) => {
      const id = idOf(key);
      const found = things.get(id) ?? { key: id, account, seen: new Map(), open: new Map() };
      things.set(id, found);
      return found;
    };
    for (const { key, account, kind, seen } of steps) thing(key, account).seen.set(kind, seen);
    for (const run of runs) thing(run.subject, run.accountId).open.set(run.kind, run);
    return [...things.values()].map((one): Thing => ({ ...one, road: walk({ stages, seen: one.seen, open: one.open, now: scope.to, joins }) }));
  };
  const groups = [...Map.groupBy(keys, ([key]) => idOf(key))];
  while (groups.length) {
    let tries = 0;
    const here = groups.splice(0, groups.findIndex(([, each]) => (tries += each.reduce((sum, [, n]) => sum + n, 0)) >= AT_ONCE) + 1 || groups.length);
    const rows = await query<Row>(`SELECT key, kind, account, first, last, did, run, code FROM (${STEPS})`, { params: { ...params, keys: here.flatMap(([, each]) => each.map(([key]) => key)) } });
    const runs = here.flatMap(([id]) => waits.get(id) ?? []);
    for (const [id] of here) { waits.delete(id); old.delete(id); }
    yield together(rows.map(({ key, kind, account, did, ...row }) => ({ key, kind, account, seen: { ...row, done: Boolean(did & DONE), skipped: Boolean(did & SKIPPED), failed: Boolean(did & FAILED) } })), runs);
  }
  if (waits.size || old.size) yield together([...old.values()].flat(), [...waits.values()].flat());
}

/** Everything that went through a process in the period, and everything still in it since a week. `find` is a part of a name, or of whose it is: "" finds them all. */
export async function thingsOf(process: Process, scope: Scope, runs: readonly OpenRun[], { start, step, count }: Slots, find?: string): Promise<{ straight: Straight; others: AsyncGenerator<Thing[]> }> {
  const stages = stagesOf(process);
  // Two ids of one thing are only known to be the same with what the app wrote on each line: then all of them are read.
  const since = Math.min(scope.from, scope.to - (process.aliases?.length ? LOOK_BACK : DAY));
  const params = { ...paramsFor(process, scope), from: dt(since) };
  const open = mine(process, runs);
  const [left, same] = await Promise.all([
    process.aliases?.length ? [] : leftBehind({ kinds: kindsOf(process), over: stages.filter((_, i) => !stages[i + 1]?.some(({ optional }) => !optional)).flat().map(({ kind }) => kind), prefix: process.keyPrefix ?? "", env: scope.env, to: scope.to, since }),
    sameIn(process, params),
  ]);
  const busy = [...new Set([...open.map(({ subject }) => subject), ...left.map(({ key }) => key), ...same.keys(), ...same.values()])];
  // "7781 acme": the end of a name, and the beginning of whose it is.
  const words = find === undefined ? [] : [find, ...find.split(" ").map((_, i, all) => all.slice(0, i).join(" ")).filter((part) => part.length > 1)];
  const [found] = await query<Straight & { others: Tried[] }>(straightSql(process, joinsOf(process), find !== undefined), { params: { ...params, start, step, count, since: scope.from, busy, words, accounts: find ? accountsLike(find.split(" ").at(-1)!) : [] } });
  return { straight: found!, others: followedOneByOne(process, scope, params, { keys: found!.others, open, left, same }) };
}

/** One of them, wherever it is. */
export async function thingOfKey(process: Process, scope: Scope, runs: readonly OpenRun[], key: string) {
  const params = paramsFor(process, scope);
  const same = await sameIn(process, { ...params, key }, " AND id = {key:String}");
  const [things = []] = await Array.fromAsync(followedOneByOne(process, scope, params, { keys: [[key, 1]], open: mine(process, runs).filter(({ subject }) => subject === key), same }));
  return things[0];
}
/** The newest of a customer. One that is still in hand is among those `thingsOf` gives. */
export async function thingsOfAccount(process: Process, scope: Scope, account: string, most: number) {
  const params = { ...paramsFor(process, scope), account };
  const its = " AND AccountId = {account:String}";
  const [rows, same] = await Promise.all([query<{ key: string; n: number }>(`SELECT ${KEY} AS key, count() AS n ${TRIES}${its} GROUP BY key ORDER BY max(Timestamp) DESC LIMIT ${most}`, { params }), sameIn(process, params, its)]);
  return (await Array.fromAsync(followedOneByOne(process, scope, params, { keys: rows.map(({ key, n }): Tried => [key, n]), open: [], same }))).flat();
}
/** Whose they are, of those with this in their name. */
export const accountsWith = async (process: Process, scope: Scope, name: string) => (await query<{ account: string }>(`SELECT DISTINCT AccountId AS account ${TRIES} AND account != '' AND positionCaseInsensitiveUTF8(${KEY}, {name:String}) > 0 LIMIT 5000`, { params: { ...paramsFor(process, scope), name } })).map(({ account }) => account);
