import { refusalOf, streak } from "../answers/blocked.ts";
import { registry } from "../extensions/index.ts";
import { query } from "../lib/clickhouse.ts";
import { EXT_FAILED, EXT_METHOD, EXT_OP } from "./backend.ts";
import { bucketOf, bucketTimes, dt, HttpError, scopeOf, scopeParams, where, type Scope, type ScopeInput } from "./http.ts";
import { type Place } from "./parts.ts";
import { queueBoard, type Queue } from "./queues.ts";
import { changeOf, codeAt, FEWEST, heardWhole, linedOn, minutesOf, MS, type Side } from "./routes.ts";

/** A call that left for somebody else's server. */
export const OUT = "PeerHost != '' AND DbStatement = '' AND SpanAttributes['db.system'] = ''";
/** The app may name the provider itself. If not, the catalogue does, and if neither knows it, its address is its name. */
const NAMED = "anyLast(SpanAttributes['peer.service'])";
const nameOf = (host: string, said = "") => registry.catalog.providers[host] ?? (said || host);
const isNamed = (host: string, said: string) => Boolean(registry.catalog.providers[host] ?? said);
const P95 = "quantileTDigest(0.95)(Duration) / 1e6";
const ENTRY = "if(Kind = 'task', TaskKind, concat(Method, ' ', Route))";
const MINUTE = 60_000;
/** What a provider does now is what it did in these minutes. */
const NOW = 15 * MINUTE;

export type Trouble = { /** "429, too fast" */ why: string; status: number; since: number; /** Since it began. */ asked: number; refused: number; /** What it still takes a minute, when it refuses for the pace. */ allowed: number | null };
type Minute = { at: number; asked: number; refused: number; status: number };
/** A provider is in trouble when it turned down five calls and one in ten over the last quarter of an hour. Fewer are bad calls, and they are issues of ours. */
export function troubleOf(minutes: readonly Minute[], to: number): Trouble | null {
  const late = minutes.filter(({ at }) => at > to - NOW);
  const [asked, refused] = [late.reduce((sum, one) => sum + one.asked, 0), late.reduce((sum, one) => sum + one.refused, 0)];
  if (refused < 5 || refused < asked * 0.1) return null;
  const since = streak(minutes);
  const during = minutes.filter(({ at }) => at >= since);
  const status = [...Map.groupBy(during.filter((one) => one.refused), (one) => one.status)].map(([code, list]) => ({ code, n: list.reduce((sum, one) => sum + one.refused, 0) })).toSorted((a, b) => b.n - a.n)[0]!.code;
  // The minute it began in and the one that is still filling are not whole.
  const taken = during.slice(1, -1).map((one) => one.asked - one.refused).toSorted((a, b) => a - b);
  const all = { asked: during.reduce((sum, one) => sum + one.asked, 0), refused: during.reduce((sum, one) => sum + one.refused, 0) };
  return { why: refusalOf(status, all.refused * 2 >= all.asked), status, since, ...all, allowed: status === 429 ? (taken[Math.floor(taken.length / 2)] ?? null) : null };
}
/** Minute by minute over the last day: when trouble began does not depend on the period on screen. */
const MINUTES = (extra = "") => `SELECT PeerHost AS host, toUnixTimestamp(toStartOfMinute(Timestamp)) * 1000 AS at, count() AS asked, countIf(${EXT_FAILED}) AS refused, topKIf(1)(HttpStatus, ${EXT_FAILED})[1] AS status FROM spans WHERE Timestamp >= toDateTime64({to:String}, 3) - INTERVAL 1 DAY AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND ${OUT} ${extra} GROUP BY host, at ORDER BY at`;

/** The first length of time and the one that is still filling are shorter than the others. */
const perMinuteIn = (scope: Scope) => (t: number) => MINUTE / Math.max(MINUTE / 4, Math.min(t + scope.bucket * 1000, scope.to) - Math.max(t, scope.from));
const paramsOf = (scope: Scope) => ({ ...scopeParams(scope), now: dt(Math.max(scope.from, scope.to - NOW)), prevFrom: dt(scope.from - (scope.to - scope.from)) });
const heldBy = async (input: ScopeInput, host: string) => (await queueBoard({ ...input, services: "" })).queues.filter(({ blocker }) => blocker?.host === host).map(({ id, noun, waiting, oldest }: Queue) => ({ id, noun, waiting, oldest }));
/** Which providers are in trouble is known long before the rest of the page: what waits for them is asked at once. */
async function inTrouble(input: ScopeInput, params: Record<string, string | number | string[] | undefined>, to: number) {
  const minutes = Map.groupBy(await query<Minute & { host: string }>(MINUTES(), { params }), ({ host }) => host);
  const troubles = [...minutes].flatMap(([host, list]) => { const trouble = troubleOf(list, to); return trouble ? [[host, trouble] as const] : []; });
  return { troubles: new Map(troubles), held: new Map(await Promise.all(troubles.map(async ([host]) => [host, await heldBy(input, host)] as const))) };
}

export async function providerBoard(input: ScopeInput) {
  const scope = scopeOf(input, 60);
  const params = paramsOf(scope);
  const MINE = `${where(scope)} AND ${OUT}`;
  const [rows, series, before, users, { troubles, held }] = await Promise.all([
    query<{ host: string; said: string; calls: number; late: number; failed: number; p95: number; first: number }>(`SELECT PeerHost AS host, ${NAMED} AS said, count() AS calls, countIf(Timestamp >= toDateTime64({now:String}, 3)) AS late, countIf(${EXT_FAILED}) AS failed, ${P95} AS p95, ${MS("min(Timestamp)")} AS first FROM spans WHERE ${MINE} GROUP BY host ORDER BY calls DESC LIMIT 500`, { params }),
    query<{ host: string; t: number; calls: number; failed: number }>(`SELECT PeerHost AS host, ${bucketOf("Timestamp")} AS t, count() AS calls, countIf(${EXT_FAILED}) AS failed FROM spans WHERE ${MINE} GROUP BY host, t`, { params }),
    query<{ host: string; calls: number }>(`SELECT PeerHost AS host, count() AS calls FROM spans WHERE Timestamp >= toDateTime64({prevFrom:String}, 3) AND Timestamp < toDateTime64({from:String}, 3) AND Environment = {env:String} AND ${OUT} GROUP BY host`, { params }),
    query<{ host: string; entry: string }>(
      `SELECT s.host AS host, topK(1)(l.entry)[1] AS entry FROM (SELECT PeerHost AS host, TraceId FROM spans WHERE ${MINE} AND TraceId != '' ORDER BY Timestamp DESC LIMIT 100 BY host) AS s
       INNER JOIN (SELECT TraceId, any(${ENTRY}) AS entry FROM logs WHERE ${where(scope)} AND Kind IN ('request', 'task') AND TraceId IN (SELECT TraceId FROM spans WHERE ${MINE} AND TraceId != '' ORDER BY Timestamp DESC LIMIT 100 BY PeerHost) GROUP BY TraceId) AS l ON s.TraceId = l.TraceId GROUP BY host`,
      { params },
    ),
    inTrouble(input, params, scope.to),
  ]);
  const slots = bucketTimes(scope);
  const lined = linedOn(slots);
  const points = Map.groupBy(series, ({ host }) => host);
  const known = new Map(before.map((row) => [row.host, row.calls]));
  const uses = new Map(users.map((row) => [row.host, row.entry]));
  const each = perMinuteIn(scope);
  const list = rows.map(({ host, said, calls, late, failed, p95, first }) => {
    const mine = points.get(host) ?? [];
    return {
      host, name: nameOf(host, said), named: isNamed(host, said),
      perMinute: calls / minutesOf(scope), perMinuteNow: late / Math.max(1, Math.min(NOW, scope.to - scope.from) / MINUTE), failed: failed / calls, p95, calls,
      /** Nobody called it before that. */
      since: !known.get(host) && first > scope.from + 2 * scope.bucket * 1000 ? first : null,
      usedBy: uses.get(host) ?? "",
      trouble: troubles.get(host) ?? null,
      asked: lined(mine, (row) => row.calls * each(row.t), 0), refused: lined(mine, (row) => row.failed * each(row.t), 0),
    };
  });
  list.sort((a, b) => Number(Boolean(b.trouble)) - Number(Boolean(a.trouble)) || Number(b.named) - Number(a.named) || b.calls - a.calls);
  const waiting = list.filter(({ trouble }) => trouble).map(({ host }) => [host, held.get(host) ?? []] as const);
  return { start: slots[0] ?? scope.from, step: scope.bucket * 1000, providers: list, waiting: Object.fromEntries(waiting) };
}
export type ProviderBoard = Awaited<ReturnType<typeof providerBoard>>;
export type ProviderRow = ProviderBoard["providers"][number];

export type CallsKind = "failed" | "slow" | "latest";
const ORDER: Record<CallsKind, string> = { slow: "ORDER BY Duration DESC", failed: `AND ${EXT_FAILED} ORDER BY Timestamp DESC`, latest: "ORDER BY Timestamp DESC" };

export async function providerPage(input: ScopeInput & { host: string; calls?: CallsKind }) {
  const scope = scopeOf(input, 60);
  const params = { ...paramsOf(scope), host: input.host };
  const HOST = "PeerHost = {host:String}";
  const MINE = `${where(scope)} AND ${OUT} AND ${HOST}`;
  const [[all], [before], series, minutes, calls, kinds, codes, versions, [last], places] = await Promise.all([
    query<{ calls: number; failed: number; p95: number; usual: number; said: string; first: number }>(`SELECT count() AS calls, countIf(${EXT_FAILED}) AS failed, ${P95} AS p95, median(Duration) / 1e6 AS usual, ${NAMED} AS said, ${MS("min(Timestamp)")} AS first FROM spans WHERE ${MINE}`, { params }),
    query<{ calls: number; failed: number; p95: number; first: number }>(`SELECT count() AS calls, countIf(${EXT_FAILED}) AS failed, ${P95} AS p95, ${MS("min(Timestamp)")} AS first FROM spans WHERE Timestamp >= toDateTime64({prevFrom:String}, 3) AND Timestamp < toDateTime64({from:String}, 3) AND Environment = {env:String} AND ${OUT} AND ${HOST}`, { params }),
    query<{ t: number; calls: number; failed: number; p95: number; usual: number }>(`SELECT ${bucketOf("Timestamp")} AS t, count() AS calls, countIf(${EXT_FAILED}) AS failed, ${P95} AS p95, median(Duration) / 1e6 AS usual FROM spans WHERE ${MINE} GROUP BY t`, { params }),
    query<Minute>(MINUTES(`AND ${HOST}`), { params }),
    query<{ trace: string; at: number; call: string; method: string; status: number; took: number; failed: number }>(`SELECT TraceId AS trace, ${MS("Timestamp")} AS at, ${EXT_OP} AS call, ${EXT_METHOD} AS method, HttpStatus AS status, Duration / 1e6 AS took, ${EXT_FAILED} AS failed FROM spans WHERE ${MINE} ${ORDER[input.calls ?? "latest"]} LIMIT 50`, { params }),
    query<{ call: string; method: string; calls: number; failed: number; p95: number }>(`SELECT ${EXT_OP} AS call, ${EXT_METHOD} AS method, count() AS calls, countIf(${EXT_FAILED}) AS failed, ${P95} AS p95 FROM spans WHERE ${MINE} GROUP BY call, method ORDER BY calls DESC LIMIT 50`, { params }),
    query<{ status: number; says: string; n: number }>(`SELECT HttpStatus AS status, topKIf(1)(StatusMessage, StatusMessage != '')[1] AS says, count() AS n FROM spans WHERE ${MINE} GROUP BY status ORDER BY n DESC LIMIT 12`, { params }),
    query<Side & { version: string; at: number }>(`SELECT ServiceVersion AS version, ${MS("min(Timestamp)")} AS at, count() AS calls, countIf(${EXT_FAILED}) AS failed, ${P95} AS p95, 1 AS queries FROM spans WHERE ${MINE} AND ServiceVersion != '' GROUP BY version ORDER BY at DESC LIMIT 10`, { params }),
    query<{ at: number; status: number; says: string; call: string; method: string; trace: string }>(`SELECT ${MS("Timestamp")} AS at, HttpStatus AS status, StatusMessage AS says, ${EXT_OP} AS call, ${EXT_METHOD} AS method, TraceId AS trace FROM spans WHERE ${MINE} AND ${EXT_FAILED} ORDER BY Timestamp DESC LIMIT 1`, { params }),
    query<Place>(`SELECT SpanAttributes['code.file.path'] AS path, toUInt32OrZero(SpanAttributes['code.line.number']) AS line, any(SpanAttributes['code.function.name']) AS name FROM spans WHERE ${MINE} AND path != '' GROUP BY path, line ORDER BY count() DESC LIMIT 1`, { params }),
  ]);
  if (!all?.calls) throw new HttpError(404, "Nobody called this provider in this period.");
  // Of very many calls, those of one trace in several say as well who makes them.
  const one = Math.ceil(all.calls / 20_000);
  const KEPT = "AND TraceId != '' AND cityHash64(TraceId) % {one:UInt32} = 0";
  const callers = await query<{ entry: string; job: number; calls: number; failed: number }>(
    `SELECT l.entry AS entry, l.job AS job, sum(s.n) * {one:UInt32} AS calls, sum(s.failed) * {one:UInt32} AS failed FROM (SELECT TraceId, count() AS n, countIf(${EXT_FAILED}) AS failed FROM spans WHERE ${MINE} ${KEPT} GROUP BY TraceId) AS s
     INNER JOIN (SELECT TraceId, any(${ENTRY}) AS entry, any(Kind = 'task') AS job FROM logs WHERE ${where(scope)} AND Kind IN ('request', 'task') AND TraceId IN (SELECT TraceId FROM spans WHERE ${MINE} ${KEPT}) GROUP BY TraceId) AS l ON s.TraceId = l.TraceId GROUP BY entry, job ORDER BY calls DESC LIMIT 20`,
    { params: { ...params, one } },
  );
  const traces = calls.map(({ trace }) => trace).filter(Boolean);
  // The line of a call is written when it is over.
  const around = { after: dt(Math.min(...calls.map(({ at }) => at)) - 60_000), before: dt(Math.max(...calls.map(({ at }) => at)) + 6 * 3_600_000) };
  const entries = new Map((traces.length ? await query<{ trace: string; entry: string; job: number }>(`SELECT TraceId AS trace, any(${ENTRY}) AS entry, any(Kind = 'task') AS job FROM logs WHERE Timestamp >= toDateTime64({after:String}, 3) AND Timestamp <= toDateTime64({before:String}, 3) AND Environment = {env:String} AND Kind IN ('request', 'task') AND TraceId IN {traces:Array(String)} GROUP BY trace`, { params: { ...params, ...around, traces } }) : []).map((row) => [row.trace, row]));
  const trouble = troubleOf(minutes, scope.to);
  const slots = bucketTimes(scope);
  const lined = linedOn(slots);
  const each = perMinuteIn(scope);
  const minutesIn = minutesOf(scope);
  return {
    host: input.host, name: nameOf(input.host, all.said), trouble,
    perMinute: all.calls / minutesIn, failed: all.failed, calls: all.calls, p95: all.p95, usual: all.usual,
    previous: before && before.calls >= FEWEST && heardWhole(before.first, scope) ? { perMinute: before.calls / minutesIn, p95: before.p95, failed: before.failed / before.calls } : null,
    since: !before?.calls && all.first > scope.from + 2 * scope.bucket * 1000 ? all.first : null,
    change: changeOf(versions, scope.from),
    releases: versions.filter(({ at }) => at > scope.from + scope.bucket * 1000).map(({ version, at }) => ({ version, at })),
    waiting: trouble ? await heldBy(input, input.host) : [],
    last: last ?? null,
    start: slots[0] ?? scope.from, step: scope.bucket * 1000,
    series: { asked: lined(series, (row) => row.calls * each(row.t), 0), refused: lined(series, (row) => row.failed * each(row.t), 0), share: lined(series, (row): number | null => row.failed / row.calls, null), p95: lined(series, (row): number | null => row.p95, null), usual: lined(series, (row): number | null => row.usual, null) },
    /** Which calls these are: the page keeps the last list out while the next one comes. */ listed: input.calls ?? "latest",
    list: calls.map(({ failed, ...call }) => ({ ...call, failed: Boolean(failed), entry: entries.get(call.trace)?.entry ?? "", job: Boolean(entries.get(call.trace)?.job) })),
    kinds: kinds.map(({ calls: n, ...kind }) => ({ ...kind, perMinute: n / minutesIn, failed: kind.failed / n })),
    codes,
    callers: callers.map(({ job, calls: n, ...one }) => ({ ...one, job: Boolean(job), perMinute: n / minutesIn })),
    place: places[0] ? { ...places[0], source: await codeAt(places[0], versions[0]?.version) } : null,
  };
}
export type ProviderPage = Awaited<ReturnType<typeof providerPage>>;
