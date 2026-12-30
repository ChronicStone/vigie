import { TOOK } from "../lib/took.ts";
import { ownNames } from "../lib/own-names.ts";
import { type Visit, visitsOf, worstFirst } from "../answers/visits.ts";
import { accountFacts, accountName, personFacts, personName } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { issueSql } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";
import { clockOf, DAY, paramsOf, SLOT } from "./clock.ts";
import { BY_HAND, MS, type Trouble, troubles, upper, type Way, waysOf } from "./customers.ts";
import { dt, HttpError, scopeOf, scopeParams, where, type ScopeInput } from "./http.ts";
import { households } from "./households.ts";
import { titleOf } from "./issues.ts";
import { areaOf } from "./map.ts";
import { GAVE_UP } from "./queues.ts";
import { type IssueDb } from "./reliability.ts";
import { inWords } from "./runs.ts";

export type Did = {
  id: string;
  at: number;
  kind: "person" | "service" | "queue" | "mail";
  says: string;
  /** A route: it is read as code. */
  isRoute: boolean;
  /** Beside it: what a job was for, what a request was refused with, what they came with. */
  note: string;
  took: number | null;
  /** How it ended, in a word. Empty for a visit. */
  end: string;
  bad: boolean;
  to: string;
};
export type Point = { at: number; n: number; bad: number };
/** What was asked in one hour, and how much of it was refused or failed. */
export type Hour = Point & { refused: number };
/** The same thing asked again and again is one line. */
export type Call = { id: string; at: number; method: string; route: string; status: number; took: number; to: string; times: number };
const WHICH = { writes: "Method NOT IN ('GET', 'HEAD', 'OPTIONS')", reads: "Method IN ('GET', 'HEAD', 'OPTIONS')", refused: "Status BETWEEN 400 AND 499" } as const;
export type Which = keyof typeof WHICH;

const STEPS = 150;
const LANES = 6;
const MAIL = /e?mail/i;
/** What the browser says, in the words of its owner. */
const SYSTEMS: Record<string, string> = ownNames({ iOS: "iPhone", "Mac OS X": "macOS", "Mac OS": "macOS" });
const deviceOf = (browser: string, system: string) => [browser, SYSTEMS[system] ?? system].filter(Boolean).join(", ");

type Asked = ScopeInput & { of: "accounts" | "people"; id: string };
/** A browser only says which person it was: that counts for their account too. */
const mineOf = (of: Asked["of"]) => (of === "accounts" ? "(AccountId = {id:String} OR (AccountId = '' AND UserId IN {people:Array(String)}))" : "UserId = {id:String}");
const whoIs = async ({ of, id, ...input }: Asked) => ({ id, people: of === "accounts" ? (await households(input)).peopleOf(id) : [] });

/** On which systems they are, and with a program of theirs: the three that ask the most. */
function comesWith(devices: readonly { browser: string; system: string; n: number }[], keys: readonly { calls: number }[]) {
  const sum = (all: readonly number[]) => all.reduce((total, n) => total + n, 0);
  const systems = [...Map.groupBy(devices, ({ browser, system }) => SYSTEMS[system] ?? (system || browser))].map(([name, all]) => ({ name, n: sum(all.map(({ n }) => n)) }));
  return [...systems, ...(keys.length ? [{ name: "API key", n: sum(keys.map(({ calls }) => calls)) }] : [])].toSorted((a, b) => b.n - a.n).slice(0, 3);
}

/** One customer: what they are to you, what goes wrong for them, and where they were. */
export async function customerFile({ of, id, ...input }: Asked) {
  const clock = clockOf(input, STEPS);
  const params = { ...paramsOf(clock), ...(await whoIs({ of, id, ...input })) };
  const mine = `${where(clock.scope)} AND ${mineOf(of)}`;
  const long = { ...params, from: dt(Math.min(clock.scope.from, input.to - 30 * DAY)) };
  const week = { ...params, from: dt(input.to - 7 * DAY) };
  const [heads, usual, slots, hours, routes, people, devices, keys, issues, { found }] = await Promise.all([
    query<{ events: number; requests: number; writes: number; reads: number; refused: number; p95: number; last: number; asked: number; account: string }>(`SELECT count() AS events, countIf(Kind = 'request') AS requests, ${Object.entries(WHICH).map(([name, is]) => `countIf(Kind = 'request' AND ${is}) AS ${name}`).join(", ")}, if(countIf(${BY_HAND}) = 0, 0, ${MS(`maxIf(Timestamp, ${BY_HAND})`)}) AS asked, quantileTDigestIf(0.95)(DurationMs, Kind = 'request') AS p95, ${MS("max(Timestamp)")} AS last, max(AccountId) AS account FROM logs WHERE ${mine}`, { params }),
    query<{ p95: number }>(`SELECT quantileTDigest(0.95)(DurationMs) AS p95 FROM logs WHERE ${where(clock.scope)} AND Kind = 'request'`, { params }),
    // A job that worked in the end is no trouble: only its last run can be bad.
    query<{ slot: number; kind: string; n: number; hand: number; bad: number }>(`SELECT ${SLOT("Timestamp")} AS slot, toString(Kind) AS kind, count() AS n, countIf(${BY_HAND}) AS hand, countIf(if(Kind = 'task', ${GAVE_UP} AND (TaskId, Timestamp) IN (SELECT TaskId, max(Timestamp) FROM logs WHERE ${mine} AND Kind = 'task' GROUP BY TaskId), Status >= 500)) AS bad FROM logs WHERE ${mine} AND Kind IN ('request', 'task') GROUP BY slot, kind ORDER BY slot`, { params }),
    // Their habits, whatever the period: seven days that end with it. Whoever asks for nothing has the jobs that ran for them.
    query<Hour & { jobs: number }>(`SELECT ${MS("toStartOfHour(Timestamp)")} AS at, countIf(Kind = 'request') AS n, countIf(Kind = 'request' AND ${WHICH.refused}) AS refused, countIf(Kind = 'request' AND Status >= 500) AS bad, countIf(Kind = 'task') AS jobs FROM logs WHERE ${mine} AND Kind IN ('request', 'task') GROUP BY at ORDER BY at`, { params: week }),
    query<{ route: string; n: number }>(`SELECT Route AS route, count() AS n FROM logs WHERE ${mine} AND Kind = 'request' AND Route != '' GROUP BY route`, { params }),
    of === "accounts" ? query<{ id: string; seen: number }>(`SELECT UserId AS id, ${MS("max(Timestamp)")} AS seen FROM logs WHERE ${mine} AND UserId != '' GROUP BY id ORDER BY seen DESC LIMIT 100`, { params }) : [],
    query<{ browser: string; system: string; n: number }>(`SELECT LogAttributes['userAgent.browser.name'] AS browser, LogAttributes['userAgent.os.name'] AS system, count() AS n FROM logs WHERE ${mine} AND ${BY_HAND} AND browser != '' GROUP BY browser, system ORDER BY n DESC LIMIT 20`, { params }),
    query<{ key: string; calls: number; refused: number; last: number }>(`SELECT Field_apiKey_id AS key, count() AS calls, countIf(Outcome = 'denied' OR Status IN (401, 403)) AS refused, ${MS("max(Timestamp)")} AS last FROM logs WHERE ${mine} AND Field_apiKey_id != '' GROUP BY key ORDER BY last DESC LIMIT 20`, { params }),
    query<{ issue: string; last: number }>(`SELECT ${issueSql(input.env)} AS issue, ${MS("max(Timestamp)")} AS last FROM logs WHERE ${where(clock.scope)} AND ${mineOf(of)} AND Fingerprint != '' GROUP BY issue ORDER BY last DESC LIMIT 20`, { params: long }),
    troubles(input),
  ]);
  const head = heads[0];
  const account = of === "accounts" ? id : head?.account || ((await households(input)).accountOf(id) ?? "");
  const facts = of === "accounts" ? accountFacts(id) : undefined;
  const person = of === "people" ? personFacts(id) : undefined;
  const isKnown = facts !== undefined || person !== undefined || issues.length > 0;
  const isLong = input.to - input.from >= 30 * DAY;
  // Over a month, whoever is known has a page, even when they did nothing.
  if (!head?.events && !(isKnown && isLong)) throw new HttpError(404, isKnown ? "Not here in this period." : `Nobody by this id was here in ${isLong ? "30 days" : "this period"}.`);
  const points = (kind: string): Point[] => slots.filter((row) => row.kind === kind).map(({ slot, n, bad }) => ({ at: clock.start + Number(slot) * clock.step, n, bad }));
  const [requests, jobs] = [points("request"), points("task")];
  const asked = head?.asked ?? 0;
  const areas = Map.groupBy(routes, ({ route }) => areaOf(route));
  const isAsking = hours.some(({ n }) => n > 0);
  const known = new Map(readable().query<IssueDb, [string]>("SELECT * FROM issues WHERE environment = ?").all(input.env).map((issue) => [issue.fingerprint, issue]));
  // A person of an account met some of its problems; what waits is the whole account's.
  const wrong = (found.get(account || id) ?? []).filter(({ person: who }) => of === "accounts" || !who || who === id);
  const [worst] = wrong;
  const same = worst ? [...found].flatMap(([who, [first]]) => (who !== (account || id) && first?.cause === worst.cause ? [{ id: who, of: accountName(who) || !personName(who) ? ("accounts" as const) : ("people" as const), name: accountName(who) || personName(who) || who, at: first.at, waits: first.waits }] : [])) : [];
  return {
    id, of, name: (of === "accounts" ? accountName(id) : personName(id)) || id,
    account: of === "people" && account ? { id: account, name: accountName(account) || account } : null,
    email: facts?.email ?? person?.email ?? "", plan: facts?.plan ?? "", since: facts?.since ?? "", worth: facts?.worth ?? null,
    requests: head?.requests ?? 0, calls: { writes: head?.writes ?? 0, reads: head?.reads ?? 0, refused: head?.refused ?? 0 }, p95: head?.requests ? head.p95 : null, usual: usual[0]?.p95 ?? null, seen: head?.events ? asked || head.last : null, isHere: asked > 0 && input.to - asked < 5 * 60_000,
    errors: wrong.reduce((sum, one) => sum + (one.waits || one.job ? 0 : one.times), 0) + jobs.reduce((sum, { bad }) => sum + bad, 0),
    troubles: mergedByCause(wrong).slice(0, 20), same,
    hours: hours.map(({ at, n, refused, bad, jobs }): Hour => ({ at, n: isAsking ? n : jobs, refused, bad })),
    asks: [...areas].map(([name, all]) => ({ name: upper(name), n: all.reduce((sum, { n }) => sum + n, 0) })).toSorted((a, b) => b.n - a.n).slice(0, 7),
    start: clock.start, step: clock.step, now: input.to,
    lanes: { visits: visitsOf(slots.filter(({ hand }) => hand).map(({ slot }) => slot), clock, asked), requests, jobs, ways: (await waysOf(input, account || id, 2 * LANES)).filter(({ name }) => !isThem(account || id, name)).slice(0, LANES) },
    people: people.map(({ id: who, seen }) => ({ id: who, name: personName(who) || who, seen })),
    comes: comesWith(devices, keys),
    keys, issues: issues.flatMap(({ issue, last }) => (known.has(issue) ? [{ id: issue, title: titleOf(known.get(issue)!), last }] : [])),
  };
}
export type CustomerFile = Awaited<ReturnType<typeof customerFile>>;
export type { Trouble, Visit, Way };

/** What they asked for, the newest first: what changed something, what was only read, or what was refused. */
export async function customerCalls({ of, id, which, ...input }: Asked & { which: Which }): Promise<Call[]> {
  const scope = scopeOf(input);
  const params = { ...scopeParams(scope), ...(await whoIs({ of, id, ...input })) };
  const rows = await query<Omit<Call, "to" | "times"> & { trace: string }>(`SELECT EventId AS id, ${MS("Timestamp")} AS at, Method AS method, Route AS route, Status AS status, DurationMs AS took, TraceId AS trace FROM logs WHERE ${where(scope)} AND ${mineOf(of)} AND Kind = 'request' AND Route != '' AND ${WHICH[which]} ORDER BY Timestamp DESC LIMIT 500`, { params });
  const calls: Call[] = [];
  for (const { trace, ...one } of rows) {
    const last = calls.at(-1);
    if (last && last.method === one.method && last.route === one.route && last.status === one.status) last.times++;
    else calls.push({ ...one, to: trace ? `/traces/${trace}` : `/logs?event=${one.id}`, times: 1 });
  }
  return calls;
}

/** "Company north-hotel" on the page of North Hotel names nothing. */
const isThem = (id: string, says: string) => [id, id.slice(id.indexOf("_") + 1)].includes(says.split(/[ :]/).at(-1)!);

/** The same error met by two people of one account is one problem of the account. */
function mergedByCause(wrong: readonly Trouble[]) {
  const merged = new Map<string, Trouble>();
  for (const one of wrong) {
    const key = one.kind === "service" ? one.cause : one.id;
    const known = merged.get(key);
    merged.set(key, known ? { ...known, times: known.times + one.times } : one);
  }
  return [...merged.values()].toSorted(worstFirst);
}

/** All they did in the period, the newest first: when they were there, what they asked for and what was done for them. A job is one line, however often it was tried. */
export async function customerStory({ of, id, only, most = 200, ...input }: Asked & { only?: "trouble"; most?: number }): Promise<{ rows: Did[]; more: boolean }> {
  const clock = clockOf(input, STEPS);
  const params = { ...paramsOf(clock), ...(await whoIs({ of, id, ...input })), most: most + 1 };
  const mine = `${where(clock.scope)} AND ${mineOf(of)}`;
  const isBad = `if(Kind = 'task', ${GAVE_UP}, Status >= 500 OR SeverityText IN ('error', 'fatal'))`;
  const [events, slots, { found }] = await Promise.all([
    query<{ id: string; kind: string; at: number; method: string; route: string; status: number; took: number | null; trace: string; task: string; job: string; key: string; outcome: string; worker: string; code: string; body: string; bad: number }>(
      // A job that worked in the end is no trouble, so what is bad is asked of its last run.
      `SELECT * FROM (SELECT EventId AS id, toString(Kind) AS kind, ${MS("Timestamp")} AS at, Method AS method, Route AS route, Status AS status, ${TOOK} AS took, TraceId AS trace, TaskId AS task, TaskKind AS job, LogAttributes['task.key'] AS key, Outcome AS outcome, Field_workerId AS worker,
        if(Field_taskOutcome_code != '', toString(Field_taskOutcome_code), Field_taskOutcome_reason) AS code, substring(if(LogAttributes['error.message'] != '', LogAttributes['error.message'], Body), 1, 200) AS body, ${isBad} AS bad
       FROM logs WHERE ${mine} AND (Kind IN ('request', 'task') OR bad) ORDER BY Timestamp DESC LIMIT 1 BY if(TaskId != '', TaskId, EventId))${only ? " WHERE bad" : ""} ORDER BY at DESC LIMIT {most:UInt32}`,
      { params },
    ),
    query<{ slot: number; browser: string; system: string; last: number }>(`SELECT ${SLOT("Timestamp")} AS slot, argMax(LogAttributes['userAgent.browser.name'], Timestamp) AS browser, argMax(LogAttributes['userAgent.os.name'], Timestamp) AS system, ${MS("max(Timestamp)")} AS last FROM logs WHERE ${mine} AND ${BY_HAND} GROUP BY slot ORDER BY slot`, { params }),
    troubles(input),
  ]);
  const shown = events.slice(0, most);
  const more = events.length > most;
  const words = new Map((await inWords(shown.filter(({ task }) => task).map(({ task, job }) => ({ id: task, kind: job, about: "" })), input)).map((run) => [run.id, run.said && !isThem(id, run.about) ? run.about : ""]));
  const rows = shown.map((one): Did =>
    one.kind === "task"
      ? { id: one.id, at: one.at, kind: MAIL.test(one.job) ? "mail" : "queue", says: words.get(one.task) || one.job, isRoute: false, note: one.bad ? one.code : isThem(id, one.key) ? "" : about(one.key, words.get(one.task)), took: one.took, end: one.bad ? "Failed" : ENDED[one.outcome] ?? "", bad: Boolean(one.bad), to: `/jobs/runs/${one.task}` }
      : { id: one.id, at: one.at, kind: "service", says: one.route ? `${one.method} ${one.route}`.trim() : one.body, isRoute: Boolean(one.route), note: one.status >= 400 ? String(one.status) : "", took: one.took, end: one.bad ? "Failed" : one.status >= 400 ? "Refused" : "Worked", bad: Boolean(one.bad), to: one.trace ? `/traces/${one.trace}` : `/logs?event=${one.id}` });
  // The list stops somewhere: a visit older than its last line would stand alone there.
  const since = more ? shown.at(-1)!.at : clock.start;
  if (!only) {
    const last = slots.at(-1)?.last ?? 0;
    for (const [from, to] of visitsOf(slots.map(({ slot }) => slot), clock, last)) {
      const first = slots.find(({ slot }) => clock.start + Number(slot) * clock.step === from);
      if (from >= since) rows.push({ id: `visit ${from}`, at: from, kind: "person", says: "On the site", isRoute: false, note: deviceOf(first?.browser ?? "", first?.system ?? ""), took: to - from, end: "", bad: false, to: "" });
    }
  }
  if (of === "accounts") for (const one of found.get(id) ?? []) if (one.waits && one.at >= since) rows.push({ id: one.id, at: one.at, kind: "queue", says: one.says, isRoute: false, note: "", took: input.to - one.at, end: "Waiting", bad: true, to: one.to });
  return { rows: rows.toSorted((a, b) => b.at - a.at), more };
}
const ENDED: Record<string, string> = ownNames({ succeeded: "Worked", skipped: "Skipped", failed: "Retried", aborted: "Stopped" });
/** What a job was for, unless its words say it already: "parcel:PC-57257" is "PC-57257". */
const about = (key: string, says = "") => { const what = key.slice(key.lastIndexOf(":") + 1); return says.includes(what) ? "" : what; };
