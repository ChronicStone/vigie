import { shortRelease } from "../lib/short-release.ts";
import { inCommon, type Held } from "../answers/in-common.ts";
import { proofOfFix } from "../answers/proof-of-fix.ts";
import { explained, isExpected, knowsError } from "../definitions/known.ts";
import { valuesOn } from "../definitions/one.ts";
import { can } from "../access/can.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { type Doer } from "../access/types.ts";
import { config } from "../config.ts";
import { accountName, loadPeople, personName, toldApart } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { sourceAround } from "../lib/source.ts";
import { webAddress } from "../lib/web-address.ts";
import { lastVerdict, saveVerdict, undoVerdict, type Verdict, verdictsHere, worseThanUsual } from "../mcp/verdicts.ts";
import { audit } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";
import { issueOf, issueSql, partsOf, TIMES, timesIf } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";
import { lastOnIssues, resultOf } from "../triggers/sessions.ts";
import { dt, HttpError, scopeOf, scopeParams, type Actor, type ScopeInput } from "./http.ts";
import { lanesIn, traceLanes } from "./time-lanes.ts";
import { projectHere, toChange } from "./place.ts";
import type { Breadcrumb } from "../ingest/sentry/convert.ts";
import { givenPriorities, type IssueDb, updateIssue } from "./reliability.ts";
import { type SpanRow, readTrace } from "./traces.ts";

/** "mine" is what of the open ones was given to whoever asks. */
export type IssueView = "open" | "mine" | "expected" | "fixed";
const DAY = 86_400_000;
const HOUR = 3_600_000;
/** One for each day of the thirty the list looks at. */
const BARS = 30;
const MOST = 500;

const TIME = "Timestamp >= toDateTime64({from:String}, 3) AND Timestamp < toDateTime64({to:String}, 3) AND Environment = {env:String}";
/** Where an issue was seen. Events carry it, and so do the spans of apps that only send traces. */
const HITS = `(
  SELECT Fingerprint, Timestamp, if(AccountId != '', AccountId, UserId) AS Customer, AccountId, UserId, TraceId, EventId, TaskId, ServiceVersion FROM logs WHERE ${TIME} AND Fingerprint != ''
  UNION ALL
  SELECT SpanAttributes['vigie.fingerprint'] AS Fingerprint, Timestamp, if(AccountId != '', AccountId, UserId) AS Customer, AccountId, UserId, TraceId, '' AS EventId, TaskId, ServiceVersion FROM spans WHERE ${TIME} AND StatusCode = 'Error' AND SpanAttributes['vigie.fingerprint'] != ''
)`;
/** The same, each under the issue people put it in. */
const HITS_OF = (env: string) => `(SELECT * REPLACE (${issueSql(env)} AS Fingerprint) FROM ${HITS})`;
const MS = (column: string) => `toUnixTimestamp64Milli(toDateTime64(${column}, 3))`;
/** What was running: a job, a route, or an operation of the app. */
const WORK = "multiIf(TaskKind != '', TaskKind, Route != '', concat(Method, ' ', Route), Operation)";
/** Who tells the story of an issue: the events of the app or, when it sends none, its spans. Never both, or each time would count twice. */
type Teller = { table: "logs" | "spans"; /** One run of the work that has this name. */ run: string; fingerprint: string; fields: string; id: string; failed: string };
const TELLERS: Record<"logs" | "spans", Teller> = {
  logs: { table: "logs", run: `(Kind != 'log' AND ${WORK} = {work:String})`, fingerprint: "Fingerprint", fields: "LogAttributes", id: "EventId", failed: "Outcome = 'failed'" },
  spans: { table: "spans", run: "SpanName IN ({work:String}, concat('task ', {work:String}))", fingerprint: "SpanAttributes['vigie.fingerprint']", fields: "SpanAttributes", id: "SpanId", failed: "StatusCode = 'Error'" },
};
/** How many times it happened, as `TIMES` counts it. */
const timesIn = ({ id }: Teller, condition: string) => timesIf(condition).replaceAll("EventId", id);
async function tellerOf(params: Record<string, string | string[] | number>) {
  const [seen] = await query<{ spans: number; logs: number }>(`SELECT countIf(EventId = '') AS spans, countIf(EventId != '') AS logs FROM ${HITS} WHERE Fingerprint IN {fps:Array(String)}`, { params });
  return TELLERS[seen?.spans && !seen.logs ? "spans" : "logs"];
}

export const workOf = (entry: string) => entry.replace(/^task /, "");
const kindOf = (entry: string) => (entry.startsWith("task ") ? "queue" : entry.startsWith("/") ? "browser" : "service") as "queue" | "service" | "browser";
/** `tasks.run`, `webhooks.deliveries.deliver`: the operation that failed, which is where it broke and not what broke. */
const OPERATION = /^[a-z][\w-]*(?:\.[\w-]+)+$/;
/** `test-center-account-mismatch`: words that code joined. */
const JOINED = /^[a-z][a-z\d]*(?:-[a-z\d]+)+$/;
/** A title is one or two lines. Of a longer one the last word is whole. */
const short = (text: string) => (text.length <= 200 ? text : `${text.slice(0, 199).replace(/[\s/,;:([{"'-]+[^\s/]{0,40}$/, "")}…`);
/** Words begin with a capital. `getaddrinfo ENOTFOUND` and `orderId is missing` begin with code, which is written as it is. */
const asTitle = (text: string) => short(/^[a-z]+(?=[ ,:]|$)(?! E[A-Z]{3})/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text);
/** What it says is its name. The name of the class says more when there is no message, or when the message only says what was running: then the reason that the app gave goes with it. */
export function titleOf({ name, message, why = null }: Pick<IssueDb, "name" | "message"> & { why?: string | null }) {
  const first = (message.trim().split("\n")[0] ?? "").replace(/\.$/, "");
  if (first && !OPERATION.test(first)) return asTitle(first);
  if (!name || /^(?:Error|Exception)$/.test(name)) return asTitle(why ? sentenceOf(why) : first || name);
  const code = JOINED.test(name) ? asTitle(name.replaceAll("-", " ")) : name;
  return short(first && why ? `${code}: ${sentenceOf(why)}` : code);
}
const sentenceOf = (text: string) => (/^.+?[.!?](?=\s|$)/s.exec(text.trim())?.[0] ?? text.trim()).replace(/\.$/, "").replace(/\s+/g, " ");

/** Five or more in the last sixth of the period, and three times more often than before it. */
export function isGrowing(bars: readonly number[]) {
  const late = Math.max(1, Math.round(bars.length / 6));
  const sum = (part: readonly number[]) => part.reduce((all, n) => all + n, 0);
  const [recent, before] = [sum(bars.slice(-late)), sum(bars.slice(0, -late))];
  return recent >= 5 && recent / late >= 3 * (before / Math.max(1, bars.length - late));
}

/** What makes an open issue need someone now. Most have been there for weeks: they carry nothing, and nothing on them is red. */
export function stateOf({ back, first, bars }: { back: boolean; first: number; bars: readonly number[] }, { from, to }: { from: number; to: number }, now: number) {
  if (back) return "Came back" as const;
  // Not in the first tenth of the period: what is as old as the picture itself may be older than it.
  if (first >= Math.max(from + (to - from) / 10, now - DAY)) return "New" as const;
  return isGrowing(bars) ? ("Growing" as const) : null;
}

const mayChange = (env: string, actor?: Actor) => actor !== undefined && can(actor.access, "issues:write", { project: projectHere() ?? DEFAULT_PROJECT, environment: env });
/** Where an open issue stands in the list: what goes on hurting, what began today, and the rest. */
const GROUPS = ["active", "new", "quiet"] as const;
const groupOf = (state: ReturnType<typeof stateOf>, last: number, now: number): (typeof GROUPS)[number] => (state === "New" ? "new" : state !== null || last >= now - DAY ? "active" : "quiet");

/** The last agent on each issue, and what came of it. */
function agentsOn(env: string, now: number) {
  const last = new Map(lastOnIssues(env).map((one) => [issueOf(one.about), one]));
  return (fp: string, isResolved: boolean) => { const one = last.get(fp); return one ? { agent: one.agent, isOpen: !one.ended_at && !one.refused, ...resultOf(one, isResolved, now) } : null; };
}

function viewOf(issue: IssueDb, verdict: Verdict | undefined, perDay: number): Exclude<IssueView, "mine"> {
  if (issue.status === "resolved") return "fixed";
  if (issue.status === "archived" || issue.muted_by || isExpected(issue.name)) return "expected";
  return verdict?.verdict === "expected" && !worseThanUsual(verdict, perDay) ? "expected" : "open";
}

type Seen = { fp: string; n: number; customers: number; last: number };

export async function issueList(input: ScopeInput & { view?: IssueView; q?: string }, actor?: Actor) {
  const { env, from, to } = input;
  const now = Date.now();
  const hits = HITS_OF(env);
  const services = (input.services ?? "").split(",").filter(Boolean);
  const wanted = input.q?.trim().toLowerCase();
  const all = readable().query<IssueDb, [string]>("SELECT * FROM issues WHERE environment = ? ORDER BY last_seen DESC LIMIT 20000").all(env).filter((issue) => !services.length || services.includes(issue.service));
  const isWanted = (issue: IssueDb) => !wanted || `${issue.name} ${issue.message} ${issue.entry} ${issue.assignee ?? ""}`.toLowerCase().includes(wanted);
  const params = { from: dt(from), to: dt(to), env };
  // Thirty days are thirty days, today with them: each bar is one, and has its date.
  const isMonth = to - from > (BARS - 1) * DAY && to - from <= BARS * DAY;
  const slot = isMonth ? DAY : Math.max(1, Math.round((to - from) / BARS));
  const [seen, bars] = await Promise.all([
    query<Seen>(`SELECT Fingerprint AS fp, ${TIMES} AS n, uniqExactIf(Customer, Customer != '') AS customers, ${MS("max(Timestamp)")} AS last FROM ${hits} GROUP BY fp`, { params }),
    query<{ fp: string; slot: number; n: number }>(`SELECT Fingerprint AS fp, least(${BARS - 1}, intDiv(${MS("Timestamp")} - {start:Int64}, {slot:Int64})) AS slot, ${TIMES} AS n FROM ${hits} GROUP BY fp, slot`, { params: { ...params, start: from, slot } }),
  ]);
  const seenBy = new Map(seen.map((row) => [row.fp, row]));
  const barsBy = new Map<string, number[]>();
  for (const { fp, slot, n } of bars) {
    if (!barsBy.has(fp)) barsBy.set(fp, Array<number>(BARS).fill(0));
    barsBy.get(fp)![Math.max(0, slot)] = n;
  }
  const verdicts = verdictsHere(env, now);
  const priorities = givenPriorities();
  const agentOn = agentsOn(env, now);
  const days = Math.max((to - from) / DAY, 1 / 24);
  const placed = all.map((issue) => {
    const here = seenBy.get(issue.fingerprint);
    const verdict = verdicts.get(`issue:${issue.fingerprint}`);
    return { issue, here, verdict, at: viewOf(issue, verdict, (here?.n ?? 0) / days) };
  });
  const open = placed.filter(({ at }) => at === "open").map(({ issue }) => issue.fingerprint);
  // Ingestion may lag or replay: the first event says when it began, not the first time Vigie heard of it.
  const began = all.filter((issue) => issue.first_seen >= from && issue.status === "open").slice(0, 1000).map(({ fingerprint }) => fingerprint);
  const [first, [reached]] = await Promise.all([
    began.length ? query<{ fp: string; first: number }>(`SELECT Fingerprint AS fp, ${MS("min(Timestamp)")} AS first FROM ${hits} WHERE Fingerprint IN {fps:Array(String)} GROUP BY fp`, { params: { ...params, from: dt(now - 30 * DAY), fps: began } }) : [],
    // One customer can meet several of them.
    open.length ? query<{ customers: number }>(`SELECT uniqExactIf(Customer, Customer != '') AS customers FROM ${hits} WHERE Fingerprint IN {fps:Array(String)}`, { params: { ...params, fps: open } }) : [],
  ]);
  const firsts = new Map(first.map((row) => [row.fp, row.first]));
  const read = placed.map(({ issue, here, at, ...one }) => {
    const trend = barsBy.get(issue.fingerprint) ?? Array<number>(BARS).fill(0);
    const last = here?.last || issue.last_seen;
    const state = at !== "open" ? null : stateOf({ back: Boolean(issue.regressed) && issue.last_seen >= from, first: firsts.get(issue.fingerprint) ?? 0, bars: trend }, input, now);
    return { ...one, issue, at, trend, last, state, n: here?.n ?? 0, customers: here?.customers ?? 0, group: at === "open" ? groupOf(state, last, now) : null, agent: agentOn(issue.fingerprint, at === "fixed"), isMine: at === "open" && actor !== undefined && issue.assignee === actor.name };
  });
  const counts: Record<IssueView, number> = { open: 0, mine: 0, expected: 0, fixed: 0 };
  // Of all that is open, whatever is searched.
  const groups = { new: 0, active: 0, quiet: 0 };
  /** What agents do about the open ones: a fix that waits for someone, and work that goes on. */
  const fixes = { ready: 0, running: 0 };
  let waits: { pull: number; url: string | undefined } | null = null;
  const errors = Array<number>(BARS).fill(0);
  for (const { issue, at, isMine, group, agent, trend } of read) {
    if (isWanted(issue)) {
      counts[at]++;
      if (isMine) counts.mine++;
    }
    if (!group) continue;
    groups[group]++;
    if (agent?.isOpen) fixes.running++;
    else if (agent?.pull) {
      fixes.ready++;
      waits ??= { pull: agent.pull, url: agent.url };
    }
    trend.forEach((n, i) => { errors[i]! += n; });
  }
  const view = input.view ?? "open";
  const rows = read.filter(({ issue, at, isMine }) => (view === "mine" ? isMine : at === view) && isWanted(issue)).map(({ issue, verdict, at, isMine: _, ...one }) => ({
    ...one, fp: issue.fingerprint, title: titleOf(issue), kind: kindOf(issue.entry), where: workOf(issue.entry) || issue.service, service: issue.service, assignee: issue.assignee, priority: priorities.get(issue.fingerprint) ?? null, began: firsts.get(issue.fingerprint) ?? issue.first_seen,
    said: at === "open" && verdict && verdict.verdict !== "fixed" && verdict.verdict !== "expected" ? (verdict.verdict === "watch" ? "Watched" : "In a ticket") : null,
  }));
  const rankOf = ({ group }: (typeof rows)[number]) => (group ? GROUPS.indexOf(group) : 0);
  const isStill = ({ last }: (typeof rows)[number]) => Number(last >= now - HOUR);
  rows.sort((a, b) => rankOf(a) - rankOf(b) || isStill(b) - isStill(a) || b.customers - a.customers || b.n - a.n || b.last - a.last);
  return { counts, open: { groups, fixes, waits, taken: read.filter(({ issue, group }) => group && issue.assignee).length, errors, start: from, step: slot, customers: reached?.customers ?? 0 }, mayChange: mayChange(env, actor), total: rows.length, rows: rows.slice(0, MOST) };
}
export type IssueRow = Awaited<ReturnType<typeof issueList>>["rows"][number];

/** Fields that are about the error itself, about someone, or different each time: they never explain anything. */
const SAYS_NOTHING = /^(error|exception|vigie|user|enduser)\.|^(why|fix|link|reason|outcome|action|operation|path|requestId|status|http(\.response)?\.status_code)$|(id|Id|key|token|durationMs|duration|waitMs)$|^taskOutcome\./;

/** Fields whose value the errors share, and the same work that went well does not. */
async function whatTheyShare(teller: Teller, params: Record<string, string | string[]>, work: string) {
  const { table, run, fingerprint, fields: map, id, failed: broke } = teller;
  // Any 2,000 of each, not the last ones: what failed last week must not be set against what went well this morning.
  const fields = (which: string) => `SELECT one.1 AS field, one.2 AS value, count() AS n FROM (SELECT arrayJoin(arrayConcat(arrayZip(mapKeys(${map}), mapValues(${map})), [('release', toString(ServiceVersion)), ('customer', AccountId)])) AS one FROM (SELECT ${map}, ServiceVersion, AccountId FROM ${table} WHERE ${TIME} AND ${which} ORDER BY cityHash64(${id}) LIMIT 2000)) WHERE value != '' GROUP BY field, value ORDER BY n DESC LIMIT 400`;
  const WELL = `${fingerprint} = '' AND NOT (${broke}) AND ${run}`;
  const how = { params: { ...params, work } };
  const [failed, well, [sizes]] = await Promise.all([
    query<{ field: string; value: string; n: number }>(fields(`${fingerprint} IN {fps:Array(String)}`), how),
    query<{ field: string; value: string; n: number }>(fields(WELL), how),
    query<{ failed: number; well: number }>(`SELECT least(2000, countIf(${fingerprint} IN {fps:Array(String)})) AS failed, least(2000, countIf(${WELL})) AS well FROM ${table} WHERE ${TIME}`, how),
  ]);
  const wellOf = new Map(well.map((row) => [`${row.field}\n${row.value}`, row.n]));
  const wellFields = Map.groupBy(well, ({ field }) => field);
  const held: Held[] = failed.filter(({ field }) => !SAYS_NOTHING.test(field)).map(({ field, value, n }) => ({ field, value, failed: n, well: wellOf.get(`${field}\n${value}`) ?? 0 }));
  // The values of a field that only successful work has still count: they say that the field is usually there.
  for (const [field, rows] of wellFields) for (const row of rows) if (!held.some((one) => one.field === field && one.value === row.value)) held.push({ field, value: row.value, failed: 0, well: row.n });
  const found = inCommon(held, sizes?.failed ?? 0, sizes?.well ?? 0);
  const names = new Map(toldApart(found.flatMap(({ field, value }) => (field === "customer" ? [{ id: value, label: accountName(value) || value }] : []))).map(({ id, label }) => [id, label]));
  return found.map((one) => (one.field === "customer" ? { ...one, value: names.get(one.value)! } : one));
}

type Moment = { at: number; kind: "release" | "error" | "person" | "message" | "agent"; says: string; who?: string; note?: string; /** Of this issue, in this release. */ errors?: number };

export async function issuePage(input: ScopeInput & { fp: string }, actor?: Actor) {
  const issue = readable().query<IssueDb & { archived_until: number | null }, [string]>("SELECT * FROM issues WHERE fingerprint = ?").get(issueOf(input.fp));
  if (!issue || issue.environment !== input.env) throw new HttpError(404, "This issue does not exist here.");
  const now = Date.now();
  const fps = partsOf(issue.fingerprint);
  const scope = scopeOf(input, 60);
  const work = workOf(issue.entry);
  const params = { ...scopeParams(scope), fps };
  const lately = { env: input.env, fps, from: dt(now - 30 * DAY), to: dt(now), work, bucket: scope.bucket };
  const step = scope.bucket * 1000;
  const start = Math.floor(scope.from / step) * step;
  const size = Math.floor((scope.to - start) / step) + 1;
  const [teller] = await Promise.all([tellerOf(lately), loadPeople()]);
  const { table, run, fingerprint } = teller;
  const MINE = `${fingerprint} IN {fps:Array(String)}`;
  const [hits, hours, runs, customers, latest, releases, common] = await Promise.all([
    query<{ t: number; n: number }>(`SELECT toUnixTimestamp(toStartOfInterval(Timestamp, toIntervalSecond({bucket:UInt32}))) * 1000 AS t, ${TIMES} AS n FROM ${HITS} WHERE Fingerprint IN {fps:Array(String)} GROUP BY t`, { params }),
    query<{ t: number; n: number }>(`SELECT toUnixTimestamp(toStartOfHour(Timestamp)) * 1000 AS t, ${TIMES} AS n FROM ${HITS} WHERE Fingerprint IN {fps:Array(String)} GROUP BY t`, { params }),
    query<{ t: number; n: number }>(`SELECT toUnixTimestamp(toStartOfInterval(Timestamp, toIntervalSecond({bucket:UInt32}))) * 1000 AS t, count() AS n FROM ${table} WHERE ${TIME} AND ${run} GROUP BY t`, { params: { ...params, work } }),
    query<{ id: string; person: number; n: number; last: number; total: number }>(`SELECT Customer AS id, any(AccountId = '') AS person, ${TIMES} AS n, ${MS("max(Timestamp)")} AS last, count() OVER () AS total FROM ${HITS} WHERE Fingerprint IN {fps:Array(String)} AND Customer != '' GROUP BY id ORDER BY last DESC LIMIT 100`, { params }),
    query<{ event: string; trace: string; task: string; customer: string; person: number; at: number; version: string; first: number }>(`SELECT EventId AS event, TraceId AS trace, TaskId AS task, Customer AS customer, AccountId = '' AS person, ServiceVersion AS version, ${MS("Timestamp")} AS at, ${MS("min(Timestamp) OVER ()")} AS first FROM ${HITS} WHERE Fingerprint IN {fps:Array(String)} ORDER BY Timestamp DESC LIMIT 50`, { params: lately }),
    query<{ version: string; first: number; runs: number; errors: number; firstError: number }>(`SELECT ServiceVersion AS version, ${MS("min(Timestamp)")} AS first, countIf(${table === "logs" ? "Kind != 'log'" : run}) AS runs, ${timesIn(teller, MINE)} AS errors, ${MS(`minIf(Timestamp, ${MINE})`)} AS firstError FROM ${table} WHERE ${TIME} AND ServiceVersion != '' AND (${run} OR ${MINE}) GROUP BY version ORDER BY first DESC LIMIT 12`, { params: lately }),
    work ? whatTheyShare(teller, { ...lately, bucket: "" }, work).catch(() => []) : [],
  ]);
  const lined = <T extends { t: number }>(rows: T[], read: (row: T) => number) => {
    const line = Array<number>(size).fill(0);
    for (const row of rows) line[Math.round((row.t - start) / step)] = read(row);
    return line;
  };
  const nameOf = (id: string, person: number) => (person ? personName(id) : accountName(id)) || id;
  const activity = readable().query<{ at: number; actor: string; action: string; note: string | null }, [string]>("SELECT at, actor, action, note FROM issue_activity WHERE fingerprint = ? ORDER BY at DESC LIMIT 60").all(issue.fingerprint);
  const verdict = verdictsHere(input.env, now).get(`issue:${issue.fingerprint}`) ?? null;
  // Not from the releases: many an app sends none.
  const first = latest[0]?.first ?? 0;
  const since = releases.filter(({ errors }) => errors > 0).at(-1) ?? null;
  const view = viewOf(issue, verdict ?? undefined, 0);
  const errors = hits.reduce((sum, row) => sum + row.n, 0);
  const overTime = lined(hits, (row) => row.n);
  const total = runs.reduce((sum, row) => sum + row.n, 0);
  const stack = issue.stack ?? "";
  const said = explained({ ...(knowsError(issue.name) && (await valuesOn("issue", issue.fingerprint, { env: input.env, from: scope.from, to: scope.to }))), "error.name": issue.name, "error.message": issue.message });
  const timeline: Moment[] = [
    ...activity.map(({ at, actor, action, note }): Moment => ({ at, kind: "person", who: actor, says: action, ...(note && { note }) })),
    ...releases.slice(0, 6).map(({ version, first, errors }): Moment => ({ at: first, kind: "release", says: `Release ${shortRelease(version)}`, ...(errors > 0 && { errors }) })),
    ...readable().query<{ at: number; agent: string }, [string]>("SELECT coalesce(sent_at, created_at) AS at, agent FROM agent_session WHERE about_kind = 'issue' AND about = ? AND refused IS NULL ORDER BY created_at DESC LIMIT 10").all(issue.fingerprint).map(({ at, agent }): Moment => ({ at, kind: "agent", says: `${agent} started` })),
    ...(first ? [{ at: first, kind: "error" as const, says: "First error" }] : []),
  ].toSorted((a, b) => b.at - a.at);
  return {
    fp: issue.fingerprint, mayChange: mayChange(input.env, actor), title: titleOf(issue), name: issue.name, message: issue.message, kind: kindOf(issue.entry), work: work || issue.service, service: issue.service,
    status: issue.status, view, state: view === "open" ? stateOf({ back: Boolean(issue.regressed) && issue.last_seen >= scope.from, first, bars: overTime }, scope, now) : null, cameBackIn: issue.regressed ? issue.regressed_in : null, until: issue.archived_until,
    assignee: issue.assignee, priority: givenPriorities().get(issue.fingerprint) ?? null, why: said.why || issue.why, fix: said.fix || issue.fix, /** The team wrote that it is not a problem. */ expectedInCode: isExpected(issue.name), link: webAddress(issue.link), stack, ticket: webAddress(issue.linear_url),
    ticketReady: Boolean(config.linear.apiKey && config.linear.teamId),
    verdict: verdict && { says: verdict.verdict, note: verdict.note, by: verdict.author_name, at: verdict.at, usual: verdict.usual },
    muted: issue.muted_by ? (readable().query<{ id: string; pattern: string; reason: string; created_by: string }, [string]>("SELECT id, pattern, reason, created_by FROM mute_rules WHERE id = ?").get(issue.muted_by) ?? null) : null,
    start, step, errors, runs: total, customersHit: customers[0]?.total ?? 0,
    series: { errors: overTime }, /** Those that had some: the reader's own hours and days are made of them. */ hours,
    seen: { first: Math.min(issue.first_seen, first || Infinity), last: Math.max(issue.last_seen, latest[0]?.at ?? 0) },
    customers: customers.map(({ id, person, n, last }) => ({ id, person: Boolean(person), name: nameOf(id, person), n, last })),
    latest: latest.map(({ customer, person, first: _, ...one }) => ({ ...one, customer: customer && nameOf(customer, person) })),
    since: since && { version: since.version, at: since.first, firstError: since.firstError },
    releases: releases.map(({ version, first, runs, errors }) => ({ version, at: first, runs, errors })),
    common, timeline,
    source: await sourceAround(stack, releases[0]?.version).catch(() => null),
    proof: issue.status === "resolved" && issue.resolved_at ? await proofFor(issue, work) : null,
  };
}
export type IssuePage = Awaited<ReturnType<typeof issuePage>>;

/** The same work before it was called fixed and since the first release after it, hour by hour around the fix. */
export async function proofFor(issue: IssueDb, work: string) {
  const fixed = issue.resolved_at!;
  const now = Date.now();
  const params = { env: issue.environment, fps: partsOf(issue.fingerprint), work, from: dt(fixed - 7 * DAY), to: dt(now), fixed: dt(fixed) };
  const teller = await tellerOf(params);
  const { table, run, fingerprint } = teller;
  const MINE = `${TIME} AND (${run} OR ${fingerprint} IN {fps:Array(String)})`;
  const ERRORS = timesIn(teller, `${fingerprint} IN {fps:Array(String)}`);
  const [versions, [before]] = await Promise.all([
    query<{ version: string; first: number }>(`SELECT ServiceVersion AS version, ${MS("min(Timestamp)")} AS first FROM ${table} WHERE ${MINE} AND ServiceVersion != '' GROUP BY version HAVING min(Timestamp) > toDateTime64({fixed:String}, 3) ORDER BY first LIMIT 1`, { params }),
    query<{ runs: number; errors: number }>(`SELECT count() AS runs, ${ERRORS} AS errors FROM ${table} WHERE ${MINE} AND Timestamp <= toDateTime64({fixed:String}, 3)`, { params }),
  ]);
  const release = versions[0] ?? null;
  const from = release?.first ?? fixed;
  // Machines are replaced one after the other: what the old code still does beside the new one says nothing of the fix.
  const [after] = await query<{ runs: number; errors: number }>(`SELECT count() AS runs, ${ERRORS} AS errors FROM ${table} WHERE ${MINE} AND Timestamp ${release ? ">=" : ">"} toDateTime64({after:String}, 3)${release ? ` AND ServiceVersion NOT IN (SELECT ServiceVersion FROM ${table} WHERE ${MINE} AND Timestamp <= toDateTime64({fixed:String}, 3) AND ServiceVersion != '')` : ""}`, { params: { ...params, after: dt(from) } });
  const rate = before?.runs ? before.errors / before.runs : 0;
  const facts = { before: rate, runs: after?.runs ?? 0, errors: after?.errors ?? 0, release: release?.version ?? null };
  const answer = proofOfFix(facts);
  // As long before the fix as after it, so both sides are read at the same scale.
  const span = Math.min(7 * DAY, Math.max(3_600_000, now - fixed));
  const slot = Math.max(60, Math.ceil((2 * span) / 1000 / 90 / 60) * 60);
  const start = Math.floor((fixed - span) / 1000 / slot) * slot * 1000;
  const rows = await query<{ t: number; n: number }>(`SELECT toUnixTimestamp(toStartOfInterval(Timestamp, toIntervalSecond({slot:UInt32}))) * 1000 AS t, ${TIMES} AS n FROM ${HITS} WHERE Fingerprint IN {fps:Array(String)} GROUP BY t`, { params: { ...params, from: dt(start), slot } });
  const line = Array<number>(Math.floor((now - start) / (slot * 1000)) + 1).fill(0);
  for (const { t, n } of rows) line[Math.round((t - start) / (slot * 1000))] = n;
  return { ...facts, state: answer.state, says: answer.says, expected: Math.round(rate * facts.runs), fixed, releasedAt: release?.first ?? null, start, step: slot * 1000, errorsOverTime: line };
}

type Step = { id: string; name: string; kind: "service" | "queue" | "database" | "provider"; start: number; duration: number; failed: boolean; status: number };
const stepKind = (span: SpanRow): Step["kind"] => (span.statement ? "database" : span.kind === "Client" ? "provider" : span.attrs["task.kind"] || span.kind === "Consumer" ? "queue" : "service");
const SHOWN = 7;
/** What the page already says in its own places. */
const SAID = /^(error\.(stack|name|message)|exception\.(stacktrace|type|message)|vigie\.(fingerprint|why)|why|fix|link|breadcrumbs)$/;
/** The clicks, requests and console lines that a browser kept before an error. The last ones say the most. */
const BEFORE = 8;
export function justBefore(kept: string | undefined): Breadcrumb[] {
  try {
    const all: unknown = JSON.parse(kept ?? "[]");
    return Array.isArray(all) ? (all as Breadcrumb[]).slice(-BEFORE) : [];
  } catch {
    return [];
  }
}

/** One time it happened: its fields, and the steps that led to it. The first, those that failed, then the longest. */
export async function issueOccurrence({ fp, trace, event }: { fp: string; trace: string; event: string }) {
  const fps = partsOf(issueOf(fp));
  const [[log], story] = await Promise.all([
    event ? query<{ attributes: Record<string, string>; body: string; version: string; span: string }>("SELECT LogAttributes AS attributes, Body AS body, ServiceVersion AS version, SpanId AS span FROM logs WHERE EventId = {event:String} AND Fingerprint IN {fps:Array(String)} LIMIT 1", { params: { event, fps } }) : [],
    trace ? readTrace(trace) : null,
  ]);
  // An app that only sends traces said it in the step that broke.
  const broke = log ? undefined : story?.spans.find(({ attrs }) => fps.includes(attrs["vigie.fingerprint"] ?? ""));
  const said = log ?? (broke && { attributes: broke.attrs, body: broke.message, version: broke.version });
  const spans = story?.spans ?? [];
  const at = log?.span || broke?.id;
  const lanes = !story ? null : story.truncated ? await traceLanes(trace, at) : lanesIn(spans, at);
  const first = spans[0];
  const kept = new Set([first, ...spans.filter((span) => span.status === "Error"), ...spans.toSorted((a, b) => b.duration - a.duration)].filter((span) => span !== undefined).slice(0, SHOWN * 2).map(({ id }) => id));
  const steps = spans.filter(({ id }) => kept.has(id)).slice(0, SHOWN).map((span): Step => ({ id: span.id, name: span.name.replace(/^(?:task |[\w.]+:(?=[A-Z]{3,} ))/, ""), kind: stepKind(span), start: span.start - first!.start, duration: span.duration, failed: span.status === "Error", status: Number(span.attrs["http.response.status_code"] ?? 0) }));
  const attributes = Object.fromEntries(Object.entries(said?.attributes ?? {}).filter(([key]) => !SAID.test(key)).toSorted(([a], [b]) => a.localeCompare(b)));
  return { steps, /** The same as lanes: a thing that was asked twelve times is one. */ lanes, total: spans.length, lasted: Math.max(0, ...spans.map((span) => span.start - first!.start + span.duration)), attributes, before: justBefore(said?.attributes.breadcrumbs), says: said?.body ?? "", version: said?.version ?? first?.version ?? "" };
}

/** "Expected" and "watch" say what it is, "fixed" closes it, "undo" takes back the last word and what it changed. */
export async function judgeIssue({ fp: asked, verdict, note = "" }: { fp: string; verdict: "expected" | "watch" | "fixed" | "undo"; note?: string }, actor: Actor) {
  const fp = issueOf(asked);
  const issue = toChange<IssueDb>(actor, "issues:write", "issues", fp);
  const now = Date.now();
  const last = lastVerdict(issue.environment, "issue", fp);
  // Pressed again after half of many was done, or by two people: what it is already is not said twice.
  if (verdict === "undo" ? !last && issue.status === "open" : verdict === "fixed" && !note.trim() && issue.status === "resolved") return { ok: true };
  const say = (action: string, text?: string) => db.query("INSERT INTO issue_activity (fingerprint, at, actor, action, note) VALUES (?, ?, ?, ?, ?)").run(fp, now, actor.name, action, text || null);
  if (verdict === "undo") {
    if (last) undoVerdict(last.id, actor, now);
    if (issue.status !== "open") updateIssue({ fp, status: "open" }, actor);
    else if (last) say("Took it back");
  } else {
    if (verdict === "expected" && !note.trim()) throw new HttpError(400, "Say why it is expected, so that the next person can trust it.");
    const [often] = await query<{ week: number; day: number }>(`SELECT ${TIMES} / 7 AS week, ${timesIf("Timestamp >= toDateTime64({day:String}, 3)")} AS day FROM ${HITS} WHERE Fingerprint IN {fps:Array(String)}`, { params: { env: issue.environment, fps: partsOf(fp), from: dt(now - 7 * DAY), to: dt(now), day: dt(now - DAY) } });
    // The busier of the two: something that began today has no week behind it.
    const usual = Math.max(often?.week ?? 0, often?.day ?? 0);
    if (last?.verdict === verdict && verdict !== "fixed" && last.note === note.trim() && last.until === null && !worseThanUsual(last, usual)) return { ok: true };
    saveVerdict({ project: issue.project_id, environment: issue.environment, kind: "issue", target: fp, verdict, note: note.trim(), until: null, usual, before: issue.status }, actor, now);
    if (verdict === "fixed") updateIssue({ fp, status: "resolved", comment: note.trim() || undefined }, actor);
    else say(verdict === "expected" ? "Said it is expected" : "Watches it", note.trim());
  }
  audit(actor, verdict === "undo" ? "Took back a verdict" : `Judged ${verdict}`, { target: { type: "issue", id: fp, name: issue.name }, permission: "issues:write", at: { project: issue.project_id, environment: issue.environment }, ...(note.trim() && { reason: note.trim() }) });
  return { ok: true };
}

/** One after the other. One that is gone, as when somebody merged it, does not keep the others from it, and is counted. */
async function each(fps: readonly string[], change: (fp: string) => unknown) {
  let gone = 0;
  for (const fp of fps) {
    try {
      await change(fp);
    } catch (error) {
      if (fps.length === 1 || !(error instanceof HttpError && error.status === 404)) throw error;
      gone++;
    }
  }
  return { all: fps.length, gone };
}
export type ToldMany = Awaited<ReturnType<typeof each>>;
export const judgeIssues = ({ fps, ...said }: { fps: string[] } & Omit<Parameters<typeof judgeIssue>[0], "fp">, actor: Actor) => each(fps, (fp) => judgeIssue({ ...said, fp }, actor));
export const updateIssues = ({ fps, ...changes }: { fps: string[] } & Omit<Parameters<typeof updateIssue>[0], "fp">, actor: Actor) => each(fps, (fp) => updateIssue({ ...changes, fp }, actor));

/** Who an issue can be given to: the people of this Vigie, and whoever already has one. */
export function assignees(actor: Doer) {
  const people = authDb.query<{ name: string }, []>(`SELECT name FROM "user" ORDER BY name LIMIT 500`).all().map(({ name }) => name);
  const holders = readable().query<{ name: string }, []>("SELECT DISTINCT assignee AS name FROM issues WHERE assignee IS NOT NULL LIMIT 200").all().map(({ name }) => name);
  return [...new Set([actor.name, ...people, ...holders])].filter(Boolean);
}
