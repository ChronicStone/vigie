import { refusalOf } from "../answers/blocked.ts";
import { registry } from "../extensions/index.ts";
import { can } from "../access/can.ts";
import { nowReading } from "../access/reading.ts";
import { query } from "../lib/clickhouse.ts";
import { loadPeople } from "../lib/appdb.ts";
import { sourceAround } from "../lib/source.ts";
import { fewerCalls, type Fewer } from "./gone-quiet.ts";
import { issueSql, TIMES } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";
import { thinsRoute } from "../state/left-out.ts";
import { type MadeBy } from "../state/releases.ts";
import { EXT_FAILED, EXT_METHOD, EXT_OP } from "./backend.ts";
import { type Actor, dt, HttpError, MS } from "./http.ts";
import { titleOf, workOf } from "./issues.ts";
import { keep } from "./keep.ts";
import { type Marker, markers } from "./markers.ts";
import { githubSite } from "../lib/github.ts";
import { githubOf } from "../state/github.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { projectHere } from "./place.ts";
import { OWN, type Parts, partsOf, type Place, WAITS } from "./parts.ts";
import { type IssueDb } from "./reliability.ts";
import { codeAt, FEWEST, linedOn, MANY_QUERIES, type Side, worseThan } from "./routes.ts";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A release is read over the hour before it and the hour after it: longer, and it is the time of day that is compared. */
const SPAN = HOUR;
/** A new process answers its first calls slowly. That is every release, not this one. */
const WARM_UP = 5 * MINUTE;
/** What a person notices. Under it, a route that takes longer changed, and is not called broken. */
const NOTICED = 200;
const MOST = 60;
/** A provider that turns down fewer calls than that refused bad calls: they are issues of ours. */
const REFUSED = 0.1;
const OUT = "PeerHost != '' AND DbStatement = '' AND SpanAttributes['db.system'] = ''";
const P95 = "quantilesTDigestMergeIf(0.5, 0.95, 0.99)";

type Release = { version: string; at: number; /** The last thing it sent, as far back as logs are kept. */ last: number | null; /** Declared since Vigie listens, and it never said a word. */ silent: boolean; services: string[]; title: string; by: string; commit: string; branch: string; url: string; source: string };
type Window = { env: string; from: number; at: number; to: number; services: string[] };

/** Every version that ran or was declared, the last first. The one that ran when Vigie began to listen is not a release: nobody knows when it went out. */
export function releasesFrom(seen: readonly { version: string; service: string; first: number; last: number }[], declared: readonly { version: string; service: string; at: number; by: string; made: MadeBy }[]): Release[] {
  const began = Math.min(...seen.map(({ first }) => first));
  const versions = new Set([...declared, ...seen].map(({ version }) => version));
  return [...versions].flatMap((version): Release[] => {
    const [ran, said] = [seen.filter((one) => one.version === version), declared.filter((one) => one.version === version)];
    const first = Math.min(...ran.map((one) => one.first));
    if (!said.length && first < began + HOUR) return [];
    const { made, by } = said.toSorted((a, b) => b.at - a.at)[0] ?? { made: {} as MadeBy, by: "" };
    // What was heard says when it ran. A CI says when it was told to.
    const at = ran.length && first >= began + HOUR ? first : Math.min(...said.map((one) => one.at), first);
    return [{ version, at, last: ran.length ? Math.max(...ran.map((one) => one.last)) : null, silent: !ran.length && at > began, services: [...new Set([...ran, ...said].map(({ service }) => service))].toSorted(), title: made.title ?? "", by: made.author ?? by, commit: made.commit ?? "", branch: made.branch ?? "", url: made.url ?? "", source: made.source ?? "" }];
  }).toSorted((a, b) => b.at - a.at);
}

/** Which versions sent something before or since a moment, and from when to when. */
const heardIn = (env: string, side: "<" | ">=", at: number) => query<{ version: string; service: string; first: number; last: number }>(`SELECT ServiceVersion AS version, ServiceName AS service, ${MS("min(Timestamp)")} AS first, ${MS("max(Timestamp)")} AS last FROM logs WHERE Environment = {env:String} AND ServiceVersion != '' AND Timestamp ${side} toDateTime64({at:String}, 3) GROUP BY version, service`, { params: { env, at: dt(at) } });

/** Only all the logs there are tell when a version came first. Those of the last hour or two still change and are read each time, the months before them once an hour. */
export async function allReleases(env: string) {
  const lately = Math.floor(Date.now() / HOUR) * HOUR - HOUR;
  const seen = (await Promise.all([keep(`versions ${env} ${lately}`, HOUR, () => heardIn(env, "<", lately)), heardIn(env, ">=", lately)])).flat();
  const declared = readable().query<{ version: string; service: string; at: number; declared_by: string | null; made_by: string }, [string]>("SELECT version, service, at, declared_by, made_by FROM deployments WHERE environment = ? ORDER BY at DESC LIMIT 1000").all(env);
  return releasesFrom(seen, declared.map(({ declared_by, made_by, ...one }) => ({ ...one, by: declared_by ?? "", made: JSON.parse(made_by) as MadeBy })));
}

/** An hour on each side, unless another release of the same services came in between. */
function windowOf(env: string, one: Release, all: readonly Release[], now: number): Window {
  const near = all.filter((other) => other !== one && other.services.some((service) => one.services.includes(service)));
  const from = Math.max(one.at - SPAN, ...near.filter(({ at }) => at < one.at).map(({ at }) => at));
  const to = Math.min(now, one.at + SPAN, ...near.filter(({ at }) => at > one.at).map(({ at }) => at));
  return { env, from, at: one.at, to, services: one.services };
}
const paramsOf = ({ env, from, at, to, services }: Window) => ({ env, services, from: dt(from), at: dt(at), to: dt(to), warm: dt(to - at > 3 * WARM_UP ? at + WARM_UP : at) });
const during = (column: string) => `${column} >= toDateTime64({from:String}, 3) AND ${column} < toDateTime64({to:String}, 3) AND Environment = {env:String} AND ServiceName IN {services:Array(String)}`;
/** The minute it went out in belongs to it: its first failures must not read as what was there before. */
const isBefore = (column: string) => (column === "Minute" ? "Minute < toStartOfMinute(toDateTime64({at:String}, 3))" : `${column} < toDateTime64({at:String}, 3)`);
const isWarm = (column: string) => `${column} >= toDateTime64({warm:String}, 3)`;

/** Something that ran on both sides of a release, or only since. */
type Moved = { kind: "route" | "job" | "provider"; name: string; method: string; before: Side; after: Side };
type Sides = { calls: number; failed: number; p95: number; queries: number; calls0: number; failed0: number; p950: number; queries0: number };
const movedOf = (kind: Moved["kind"], method: string, name: string, row: Sides): Moved => ({ kind, name, method, before: { calls: row.calls0, failed: row.failed0, p95: row.p950, queries: row.queries0 }, after: { calls: row.calls, failed: row.failed, p95: row.p95, queries: row.queries } });

export type Broken = Moved & { failing: boolean; slower: boolean; queries: boolean };
/** What a release broke: what fails, takes longer or asks the database more since it, each compared with itself an hour before. */
export function brokenOf(moved: readonly Moved[]): Broken[] {
  return moved.flatMap((one) => {
    const { before, after, kind } = one;
    if (after.calls < FEWEST) return [];
    // New with it, or hardly called before: only its failures count, unless the few calls before failed as often.
    const { failing, slower, queries } = before.calls >= FEWEST ? worseThan(before, after) : { failing: after.failed >= 3 && after.failed >= after.calls * 0.05 && (!before.failed || after.failed / after.calls > (before.failed / before.calls) * 1.5), slower: false, queries: false };
    const worse = { failing: failing && (kind !== "provider" || after.failed >= after.calls * REFUSED), slower: slower && after.p95 - before.p95 >= NOTICED, queries };
    return worse.failing || worse.slower || worse.queries ? [{ ...one, ...worse }] : [];
  }).toSorted((a, b) => Number(b.failing) - Number(a.failing) || Number(b.queries) - Number(a.queries) || b.after.calls * b.after.p95 - a.after.calls * a.after.p95);
}

/** What a release did in its first half an hour is what it does. Sooner, that it broke nothing is not known. */
const JUDGED = 30 * MINUTE;
/** Why nothing can be said of it yet: it is just out, or nobody called what it runs. null: it broke something, nothing, or was never heard. */
export type Unsure = { why: "early"; minutes: number; of: number } | { why: "few" } | null;
export function unsureOf({ at, last }: Pick<Release, "at" | "last">, moved: readonly Moved[], broken: readonly Broken[], to: number, now: number): Unsure {
  if (last === null || broken.length) return null;
  if (to === now && now - at < JUDGED) return { why: "early", minutes: Math.max(0, Math.floor((now - at) / MINUTE)), of: JUDGED / MINUTE };
  return moved.some(({ after }) => after.calls >= FEWEST) ? null : { why: "few" };
}

async function movedIn(window: Window): Promise<Moved[]> {
  const params = paramsOf(window);
  const sums = (n: string, failed: string, when: string) => `sumIf(${n}, NOT ${when}) AS calls, sumIf(${n}, ${when}) AS calls0, sumIf(${n}, ${failed} AND NOT ${when}) AS failed, sumIf(${n}, ${failed} AND ${when}) AS failed0`;
  const [routes, jobs, providers] = await Promise.all([
    query<Sides & { method: string; name: string }>(
      `SELECT r.*, q.queries AS queries, q.queries0 AS queries0 FROM
       (SELECT Method AS method, Route AS name, ${sums("Requests", "StatusClass >= 500", isBefore("Minute"))}, ${P95}(Quantiles, ${isWarm("Minute")})[2] AS p95, ${P95}(Quantiles, ${isBefore("Minute")})[2] AS p950 FROM req_1m WHERE ${during("Minute")} AND Route != '' GROUP BY method, name) AS r
       LEFT JOIN (SELECT Method AS method, Route AS name, avgIf(DbQueries, NOT ${isBefore("Timestamp")}) AS queries, avgIf(DbQueries, ${isBefore("Timestamp")}) AS queries0 FROM logs WHERE ${during("Timestamp")} AND Kind = 'request' AND Status < 400 GROUP BY method, name) AS q ON q.method = r.method AND q.name = r.name`,
      { params },
    ),
    query<Sides & { name: string }>(`SELECT TaskKind AS name, countIf(NOT ${isBefore("Timestamp")}) AS calls, countIf(${isBefore("Timestamp")}) AS calls0, countIf(Outcome = 'failed' AND NOT ${isBefore("Timestamp")}) AS failed, countIf(Outcome = 'failed' AND ${isBefore("Timestamp")}) AS failed0, quantileTDigestIf(0.95)(DurationMs, ${isWarm("Timestamp")}) AS p95, quantileTDigestIf(0.95)(DurationMs, ${isBefore("Timestamp")}) AS p950, avgIf(DbQueries, NOT ${isBefore("Timestamp")}) AS queries, avgIf(DbQueries, ${isBefore("Timestamp")}) AS queries0 FROM logs WHERE ${during("Timestamp")} AND Kind = 'task' GROUP BY name`, { params }),
    query<Sides & { name: string; jobs: string[] }>(`SELECT PeerHost AS name, countIf(NOT ${isBefore("Timestamp")}) AS calls, countIf(${isBefore("Timestamp")}) AS calls0, countIf(${EXT_FAILED} AND NOT ${isBefore("Timestamp")}) AS failed, countIf(${EXT_FAILED} AND ${isBefore("Timestamp")}) AS failed0, quantileTDigestIf(0.95)(Duration, ${isWarm("Timestamp")}) / 1e6 AS p95, quantileTDigestIf(0.95)(Duration, ${isBefore("Timestamp")}) / 1e6 AS p950, 0 AS queries, 0 AS queries0 FROM spans WHERE ${during("Timestamp")} AND ${OUT} GROUP BY name`, { params }),
  ]);
  // A side without a call has no average: ClickHouse answers null.
  const clean = <T extends Sides>(row: T) => ({ ...row, p95: row.p95 || 0, p950: row.p950 || 0, queries: row.queries || 0, queries0: row.queries0 || 0 });
  return [...routes.map((row) => movedOf("route", row.method, row.name, clean(row))), ...jobs.map((row) => movedOf("job", "", row.name, clean(row))), ...providers.map((row) => movedOf("provider", "", row.name, clean(row)))];
}

/**
 * Those that seem called less, read a minute at a time: only then is it known whether they went quiet, had come all at once, or were one
 * person's. A route that the project keeps only a part of is called as before, whatever is stored of it. A provider names nobody: its jobs and routes do.
 */
async function fewerIn(window: Window, moved: readonly Moved[]) {
  const [first, out, end] = [Math.ceil(window.from / MINUTE), Math.floor(window.at / MINUTE), Math.floor(window.to / MINUTE)];
  const [was, is] = [out - first, end - out];
  if (was < 1 || is < 1) return [];
  const project = projectHere() ?? DEFAULT_PROJECT;
  // Of the routes a rule keeps a part of, nobody knows how often they are called: they are neither named nor held against the others.
  const whole = moved.filter(({ kind, method, name }) => !(kind === "route" && thinsRoute(project, method, name)));
  const doubtful = whole.filter(({ kind, before, after }) => kind !== "provider" && before.calls >= FEWEST && after.calls / is <= (before.calls / was) * 0.6).slice(0, 300);
  if (!doubtful.length) return [];
  const calls = `SELECT Kind AS kind, if(kind = 'task', '', Method) AS method, if(kind = 'task', TaskKind, Route) AS name, if(UserId != '', UserId, AccountId) AS who, toUnixTimestamp(toStartOfMinute(Timestamp)) / 60 AS m, count() AS n
    FROM logs WHERE ${during("Timestamp")} AND (Kind = 'request' AND Route IN {names:Array(String)} OR Kind = 'task' AND TaskKind IN {names:Array(String)}) GROUP BY kind, method, name, who, m`;
  const rows = await query<{ kind: string; method: string; name: string; m: number; all: number; shared: number; people: number }>(
    `SELECT kind, method, name, m, sum(c.n) AS all, sumIf(c.n, who != '' AND who != most) AS shared, any(known) AS people FROM (${calls}) AS c
     LEFT JOIN (SELECT kind, method, name, argMax(who, times) AS most, count() AS known FROM (SELECT kind, method, name, who, sum(n) AS times FROM (${calls}) WHERE who != '' AND m < {out:UInt32} GROUP BY kind, method, name, who) GROUP BY kind, method, name) AS b
     ON b.kind = c.kind AND b.method = c.method AND b.name = c.name GROUP BY kind, method, name, m`,
    { params: { ...paramsOf(window), names: doubtful.map(({ name }) => name), out } },
  );
  const read = Map.groupBy(rows, ({ kind, method, name }) => `${kind === "task" ? "job" : "route"} ${method} ${name}`);
  const rhythms = doubtful.map(({ kind, method, name }) => {
    const own = read.get(`${kind} ${method} ${name}`) ?? [];
    const at = new Map(own.map((row) => [row.m, row]));
    const minutes = (what: "all" | "shared", from: number, many: number) => Array.from({ length: many }, (_, i) => at.get(from + i)?.[what] ?? 0);
    return { kind, method, name, before: minutes("all", first, was), after: minutes("all", out, is), shared: { people: own[0]?.people ?? 0, before: minutes("shared", first, was), after: minutes("shared", out, is) } };
  });
  const totals = new Map([...Map.groupBy(whole, ({ kind }) => kind)].map(([kind, own]) => [kind, { was: own.reduce((sum, { before }) => sum + before.calls, 0) / was, is: own.reduce((sum, { after }) => sum + after.calls, 0) / is }]));
  return fewerCalls(rhythms, totals);
}

/** A job that fails because a provider turns it down is the same trouble, said once. */
async function onlyOnce(window: Window, broken: Broken[]) {
  const [jobs, hosts] = [broken.filter(({ kind, failing }) => kind === "job" && failing), broken.filter(({ kind, failing }) => kind === "provider" && failing)];
  if (!jobs.length || !hosts.length) return broken;
  const refused = await query<{ kind: string }>(`SELECT TaskKind AS kind, count() AS n FROM logs WHERE ${during("Timestamp")} AND Kind = 'task' AND Outcome = 'failed' AND NOT ${isBefore("Timestamp")} AND TraceId IN (SELECT TraceId FROM spans WHERE ${during("Timestamp")} AND ${OUT} AND ${EXT_FAILED} AND PeerHost IN {hosts:Array(String)}) GROUP BY kind`, { params: { ...paramsOf(window), hosts: hosts.map(({ name }) => name) } });
  const by = new Set(refused.map(({ kind }) => kind));
  return broken.filter((one) => one.kind !== "job" || !by.has(one.name));
}

/** Nothing came after it for its services: what it broke is broken now. */
const isOut = (one: Release, all: readonly Release[]) => one.last !== null && !all.some((other) => other.at > one.at && other.last !== null && other.services.some((name) => one.services.includes(name)));

type Read = { moved: Moved[]; broken: Broken[]; /** Of all its requests, the hour before and since. */ p95: { before: number; after: number } };
const p95In = async (window: Window) => {
  const [row] = await query<{ before: number | null; after: number | null }>(`SELECT ${P95}(Quantiles, ${isBefore("Minute")})[2] AS before, ${P95}(Quantiles, ${isWarm("Minute")})[2] AS after FROM req_1m WHERE ${during("Minute")}`, { params: paramsOf(window) });
  return { before: row?.before || 0, after: row?.after || 0 };
};
/** What happened around a release no longer changes once its hour is over. */
const known = new Map<string, Read>();
async function readRelease(window: Window, version: string, now: number): Promise<Read> {
  const what = nowReading();
  const key = JSON.stringify([typeof what === "string" ? what : what.project.id, window, version]);
  const found = known.get(key);
  if (found) return found;
  const [moved, p95] = await Promise.all([movedIn(window), p95In(window)]);
  const read: Read = { moved, broken: await onlyOnce(window, brokenOf(moved)), p95 };
  if (window.at + SPAN < now - 2 * MINUTE) {
    if (known.size > 1000) known.delete(known.keys().next().value!);
    known.set(key, read);
  }
  return read;
}

/** Every release, and what people marked beside them. */
export async function releaseList({ env, services }: { env: string; services?: string }, actor: Actor) {
  const now = Date.now();
  const only = services?.split(",").filter(Boolean) ?? [];
  const all = await allReleases(env);
  const shown = all.filter((one) => !only.length || one.services.some((service) => only.includes(service))).slice(0, MOST);
  const project = projectHere();
  const list = await Promise.all(shown.map(async (one) => {
    const window = windowOf(env, one, all, now);
    const { moved, broken, p95 } = await readRelease(window, one.version, now);
    return { ...one, broke: broken.length, p95, now: isOut(one, all), unsure: unsureOf(one, moved, broken, window.to, now) };
  }));
  const since = Math.min(now - 30 * 24 * HOUR, ...shown.map(({ at }) => at));
  const marked = (await markers({ env, from: since, to: now + 365 * 24 * HOUR })).filter(({ id, service }) => id && (!only.length || !service || only.includes(service)));
  return { releases: list, markers: marked as (Marker & { id: string })[], mayMark: !project || can(actor.access, "releases:write", { project, environment: env }) };
}
export type ReleaseRow = Awaited<ReturnType<typeof releaseList>>["releases"][number];

/** The last ones of a service, and those of the period for its charts. */
export async function latestReleases(env: string, service: string, from: number) {
  const now = Date.now();
  const all = await allReleases(env);
  const own = all.filter(({ services }) => services.includes(service));
  const shown = await Promise.all(own.slice(0, 5).map(async (one) => {
    const window = windowOf(env, one, all, now);
    const { moved, broken } = await readRelease(window, one.version, now);
    return { version: one.version, at: one.at, title: one.title, broke: broken.length, now: isOut(one, all), unsure: unsureOf(one, moved, broken, window.to, now), silent: one.silent };
  }));
  return { shown, inPeriod: own.filter(({ at }) => at >= from).slice(0, 20).map(({ version, at }) => ({ version, at })) };
}

const STEP = 2 * MINUTE;
const total = (moved: readonly Moved[], side: "before" | "after", read: (one: Side) => number) => moved.reduce((sum, one) => sum + (one.kind === "route" ? read(one[side]) : 0), 0);

const repositoryUrl = () => { const mine = githubOf(projectHere() ?? DEFAULT_PROJECT); return mine ? `${githubSite()}/${mine.repository}` : ""; };
/** Its commit, where the build ran: GitHub and GitLab, theirs or a company's own. Elsewhere, in the repository the project chose. */
export function commitUrl(commit: string, build: string, repository: string) {
  if (!commit) return "";
  const at = /^(https?:\/\/[^/]+\/[^/]+\/[^/]+)\/actions\/runs\//.exec(build)?.[1] ?? /^(https?:\/\/.+?\/-)\/(?:pipelines|jobs)\//.exec(build)?.[1] ?? repository;
  return at && `${at}/commit/${commit}`;
}

export async function releasePage({ env, version }: { env: string; version: string }) {
  const now = Date.now();
  const all = await allReleases(env);
  const release = all.find((one) => one.version === version);
  if (!release) throw new HttpError(404, "This release does not exist here.");
  const window = windowOf(env, release, all, now);
  const { moved, broken, p95 } = await readRelease(window, version, now);
  await loadPeople();
  const start = Math.floor((release.at - SPAN) / STEP) * STEP;
  const times = Array.from({ length: Math.ceil((Math.min(now, release.at + SPAN) - start) / STEP) }, (_, i) => start + i * STEP);
  const params = { ...paramsOf(window), start: dt(start), end: dt(times.at(-1)! + STEP) };
  const shown = `>= toDateTime64({start:String}, 3)`;
  const IN = (column: string) => `${column} ${shown} AND ${column} < toDateTime64({end:String}, 3) AND Environment = {env:String} AND ServiceName IN {services:Array(String)}`;
  const slot = (column: string) => `toUnixTimestamp(toStartOfInterval(${column}, toIntervalSecond(${STEP / 1000}))) * 1000`;
  const [series, machines, fresh, [hit]] = await Promise.all([
    query<{ t: number; calls: number; failed: number; p95: number }>(`SELECT ${slot("Minute")} AS t, sum(Requests) AS calls, sumIf(Requests, StatusClass >= 500) AS failed, quantilesTDigestMerge(0.5, 0.95, 0.99)(Quantiles)[2] AS p95 FROM req_1m WHERE ${IN("Minute")} GROUP BY t`, { params }),
    query<{ name: string; service: string; first: number; last: number }>(`SELECT InstanceId AS name, any(ServiceName) AS service, ${MS("min(Timestamp)")} AS first, ${MS("max(Timestamp)")} AS last FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({start:String}, 3) AND ServiceVersion = {version:String} AND InstanceId != '' GROUP BY name ORDER BY first LIMIT 100`, { params: { ...params, version } }),
    // New: nobody saw it in the week before.
    query<{ fp: string; n: number; customers: number; first: number }>(`SELECT ${issueSql(env)} AS fp, ${TIMES} AS n, uniqExactIf(if(AccountId != '', AccountId, UserId), AccountId != '' OR UserId != '') AS customers, ${MS("min(Timestamp)")} AS first FROM logs WHERE Environment = {env:String} AND Fingerprint != '' AND Timestamp >= toDateTime64({from:String}, 3) - INTERVAL 7 DAY AND Timestamp < toDateTime64({to:String}, 3) AND ServiceName IN {services:Array(String)} GROUP BY fp HAVING min(Timestamp) >= toDateTime64({at:String}, 3) ORDER BY n DESC LIMIT 50`, { params }),
    query<{ customers: number }>(`SELECT uniqExactIf(if(AccountId != '', AccountId, UserId), Status >= 500 AND (AccountId != '' OR UserId != '')) AS customers FROM logs WHERE ${during("Timestamp")} AND NOT ${isBefore("Timestamp")} AND Kind = 'request'`, { params }),
  ]);
  const issues = readable().query<IssueDb, [string]>("SELECT * FROM issues WHERE environment = ?").all(env);
  const back = issues.filter((one) => one.regressed_in === version).map(({ fingerprint }) => fingerprint);
  const news = [...fresh.map((row) => ({ ...row, back: false })), ...back.filter((fp) => !fresh.some((row) => row.fp === fp)).map((fp) => ({ fp, n: 0, customers: 0, first: 0, back: true }))].flatMap((row) => {
    const issue = issues.find(({ fingerprint }) => fingerprint === row.fp);
    return issue ? [{ ...row, title: titleOf(issue), work: workOf(issue.entry), job: issue.entry.startsWith("task "), stack: issue.stack ?? "" }] : [];
  });
  const lined = linedOn(times);
  const broke = await Promise.all(broken.slice(0, 12).map((one) => proofOf(one, { params, IN, slot, lined, version, news, issues })));
  const told = new Set(broke.flatMap(({ issue }) => (issue ? [issue.fp] : [])));
  const [calls0, calls] = [total(moved, "before", (side) => side.calls), total(moved, "after", (side) => side.calls)];
  const perCall = (side: "before" | "after", n: number) => (n ? total(moved, side, (each) => each.queries * each.calls) / n : 0);
  const side = (n: number, which: "before" | "after", p: number) => (n ? { failed: total(moved, which, (each) => each.failed), calls: n, p95: p, queries: perCall(which, n) } : null);
  const near = all.filter((other) => other !== release && other.services.some((name) => release.services.includes(name)));
  return {
    ...release, commitUrl: commitUrl(release.commit, release.url, repositoryUrl()), read: now, from: window.from, to: window.to, now: isOut(release, all), unsure: unsureOf(release, moved, broken, window.to, now),
    before: side(calls0, "before", p95.before), after: side(calls, "after", p95.after), // Who it hit is in the logs, and they are not kept as long as the summaries.
    customers: release.last === null ? null : (hit?.customers ?? 0),
    previous: near.find(({ at }) => at < release.at)?.version ?? null, next: near.findLast(({ at }) => at > release.at)?.version ?? null,
    broke, brokeInAll: broken.length, start, step: STEP,
    series: { failed: lined(series, (row) => row.failed / row.calls, 0), p95: lined(series, (row): number | null => row.p95, null) },
    machines, news: news.filter(({ fp }) => !told.has(fp)).map(({ stack: _, ...one }) => one),
    others: othersOf(moved, broken, window, await fewerIn(window, moved)),
  };
}
export type ReleasePage = Awaited<ReturnType<typeof releasePage>>;

/** What else moved: who is called no more or half as much, who is called for the first time, and the routes whose time changed by a fifth or more. */
function othersOf(moved: readonly Moved[], broken: readonly Broken[], { at, to }: Window, fewer: readonly Fewer[]) {
  const isOf = (all: readonly Pick<Moved, "kind" | "name" | "method">[]) => (one: Moved) => all.some(({ kind, name, method }) => kind === one.kind && name === one.name && method === one.method);
  const rest = moved.filter((one) => !isOf(broken)(one) && !isOf(fewer)(one));
  const born = rest.filter(({ before, after }) => before.calls === 0 && after.calls >= 5).map((one) => ({ kind: one.kind, name: labelOf(one), host: one.name, method: one.method, before: null, after: one.after.calls / Math.max(1, (to - at) / MINUTE) }));
  const changed = rest.filter(({ before, after }) => before.calls >= FEWEST && after.calls >= FEWEST && Math.abs(after.p95 - before.p95) >= Math.max(10, before.p95 * 0.2));
  return { fewer: fewer.slice(0, 8).map((one) => ({ kind: one.kind, name: labelOf(one), host: one.name, method: one.method, before: one.was, after: one.is })), born: born.slice(0, 8), changed: changed.toSorted((a, b) => Math.abs(b.after.p95 - b.before.p95) - Math.abs(a.after.p95 - a.before.p95)).slice(0, 8).map((one) => ({ kind: one.kind, name: labelOf(one), host: one.name, method: one.method, before: one.before.p95, after: one.after.p95 })) };
}
const labelOf = ({ kind, name }: Pick<Moved, "kind" | "name">) => (kind === "provider" ? (registry.catalog.providers[name] ?? name) : name);

type Issue = { fp: string; title: string; work: string; job: boolean; stack: string };
type Proof = { params: Record<string, string | string[]>; IN: (column: string) => string; slot: (column: string) => string; lined: ReturnType<typeof linedOn>; version: string; news: Issue[]; issues: IssueDb[] };
/** The code, the answer or the query behind one thing that broke, and how it went from two minutes to the next. */
async function proofOf(one: Broken, { params: all, IN, slot, lined, version, news, issues }: Proof) {
  const params = { ...all, name: one.name, method: one.method };
  const label = labelOf(one);
  if (one.kind === "provider") {
    const [series, [last]] = await Promise.all([
      query<{ t: number; calls: number; failed: number; p95: number }>(`SELECT ${slot("Timestamp")} AS t, count() AS calls, countIf(${EXT_FAILED}) AS failed, quantileTDigest(0.95)(Duration) / 1e6 AS p95 FROM spans WHERE ${IN("Timestamp")} AND ${OUT} AND PeerHost = {name:String} GROUP BY t`, { params }),
      query<{ status: number; says: string; call: string; method: string; trace: string; path: string; line: number; fn: string }>(`SELECT HttpStatus AS status, StatusMessage AS says, ${EXT_OP} AS call, ${EXT_METHOD} AS method, TraceId AS trace, SpanAttributes['code.file.path'] AS path, toUInt32OrZero(SpanAttributes['code.line.number']) AS line, SpanAttributes['code.function.name'] AS fn FROM spans WHERE ${during("Timestamp")} AND ${OUT} AND PeerHost = {name:String} AND ${EXT_FAILED} ORDER BY Timestamp DESC LIMIT 1`, { params }),
    ]);
    return { ...one, label, series: valuesOf(one, series, lined), issue: null, statement: null, parts: null, last: last ? { ...last, why: refusalOf(last.status) } : null, place: last?.path ? { path: last.path, line: last.line, name: last.fn } : null, source: last?.path ? await codeAt({ path: last.path, line: last.line, name: last.fn }, version) : null };
  }
  const WORK = one.kind === "job" ? "Kind = 'task' AND TaskKind = {name:String}" : "Kind = 'request' AND Method = {method:String} AND Route = {name:String}";
  const FAILED = one.kind === "job" ? "Outcome = 'failed'" : "Status >= 500";
  const after = `${during("Timestamp")} AND NOT ${isBefore("Timestamp")} AND ${WORK}`;
  const [series, [worst]] = await Promise.all([
    // The summaries of a route stay longer than its lines.
    one.kind === "route" && (one.failing || !one.queries) ? query<{ t: number; calls: number; failed: number; p95: number }>(`SELECT ${slot("Minute")} AS t, sum(Requests) AS calls, sumIf(Requests, StatusClass >= 500) AS failed, quantilesTDigestMerge(0.5, 0.95, 0.99)(Quantiles)[2] AS p95 FROM req_1m WHERE ${IN("Minute")} AND Method = {method:String} AND Route = {name:String} GROUP BY t`, { params }) : query<{ t: number; calls: number; failed: number; p95: number; queries: number }>(`SELECT ${slot("Timestamp")} AS t, count() AS calls, countIf(${FAILED}) AS failed, quantileTDigest(0.95)(DurationMs) AS p95, avg(DbQueries) AS queries FROM logs WHERE ${IN("Timestamp")} AND ${WORK} GROUP BY t`, { params }),
    query<{ fp: string }>(`SELECT ${issueSql(all.env as string)} AS fp, ${TIMES} AS n FROM logs WHERE ${after} AND Fingerprint != '' GROUP BY fp ORDER BY n DESC LIMIT 1`, { params }),
  ]);
  const row = one.failing && worst ? issues.find(({ fingerprint }) => fingerprint === worst.fp) : undefined;
  const found = row ? { fp: row.fingerprint, title: titleOf(row), stack: row.stack ?? "", isNew: news.some(({ fp }) => fp === row.fingerprint) } : null;
  const statement = one.queries && !found ? await repeatedIn(after, params, version) : null;
  const parts = one.slower && !found && !statement ? await splitOf(WORK, params) : null;
  return { ...one, label, series: valuesOf(one, series, lined), issue: found, statement, parts, last: null, place: null, source: found ? await sourceAround(found.stack, version).catch(() => null) : (statement?.source ?? null) };
}
export type BrokenPage = Awaited<ReturnType<typeof proofOf>>;

/** The figure that broke, over time. */
function valuesOf({ failing, queries }: Broken, rows: readonly { t: number; calls: number; failed: number; p95: number; queries?: number }[], lined: ReturnType<typeof linedOn>) {
  return failing ? lined(rows, (row): number | null => row.failed / row.calls, null) : queries ? lined(rows, (row): number | null => row.queries ?? null, null) : lined(rows, (row): number | null => row.p95, null);
}

/** The statement that one call runs most. */
async function repeatedIn(after: string, params: Record<string, string | string[]>, version: string) {
  // The statement of a page that also calls others is not known to be this one's.
  const last = `SELECT TraceId, DbQueries AS asked FROM logs WHERE ${after} AND TraceId != '' ORDER BY Timestamp DESC LIMIT 24`;
  const [spread] = await query<{ most: number; hash: string }>(`SELECT quantileExact(0.5)(${OWN.most}) AS most, topKIf(1)(w.hash, NOT told OR w.queries <= asked)[1] AS hash FROM (SELECT *, max(asked) OVER () > 0 AS told FROM (${last})) AS s INNER JOIN (${WAITS(`SELECT TraceId FROM (${last})`)}) AS w ON w.trace = s.TraceId`, { params });
  if (!spread || spread.most < MANY_QUERIES) return null;
  const [found] = await query<Place & { statement: string }>(`SELECT DbStatement AS statement, SpanAttributes['code.file.path'] AS path, toUInt32OrZero(SpanAttributes['code.line.number']) AS line, SpanAttributes['code.function.name'] AS name FROM spans WHERE ${during("Timestamp")} AND DbStatementHash = toUInt64OrZero({hash:String}) AND DbStatement != '' AND TraceId IN (SELECT TraceId FROM logs WHERE ${after} AND TraceId != '' ORDER BY Timestamp DESC LIMIT 24) ORDER BY path DESC LIMIT 1`, { params: { ...params, hash: spread.hash } });
  if (!found) return null;
  const place = found.path ? { path: found.path, line: found.line, name: found.name } : null;
  return { hash: spread.hash, times: spread.most, sql: found.statement, place, source: place && (await codeAt(place, version)) };
}

/** Where the time of a call went, before and since. */
async function splitOf(work: string, params: Record<string, string | string[]>): Promise<{ before: Parts; after: Parts } | null> {
  const few = `SELECT TraceId, DurationMs, DbQueries AS asked, ${isBefore("Timestamp")} AS old FROM logs WHERE ${during("Timestamp")} AND ${work} AND TraceId != '' ORDER BY cityHash64(TraceId) LIMIT 150 BY old`;
  const rows = await query<{ old: number; took: number; database: number; provider: number; cache: number }>(`SELECT old, avg(DurationMs) AS took, avg(${OWN.database}) AS database, avg(w.provider) AS provider, avg(w.cache) AS cache FROM (SELECT *, max(asked) OVER () > 0 AS told FROM (${few})) AS s LEFT JOIN (${WAITS(`SELECT TraceId FROM (${few})`)}) AS w ON w.trace = s.TraceId GROUP BY old`, { params });
  const [before, after] = [rows.find(({ old }) => old), rows.find(({ old }) => !old)];
  return before && after ? { before: partsOf(before.took, before), after: partsOf(after.took, after) } : null;
}
