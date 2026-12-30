import { shortRelease } from "../lib/short-release.ts";
import { issueSql, TIMES } from "../state/grouping.ts";
import { isHeld } from "../answers/blocked.ts";
import { failedOver } from "../answers/would-fire.ts";
import { inKeys } from "../boards/names.ts";
import type { AlertRule, AlertWhen } from "../../sdk/v1.ts";
import { pastOf } from "../alerts.ts";
import { config } from "../config.ts";
import { teamOf } from "../definitions/known.ts";
import { type PastGroup } from "../definitions/watching.ts";
import { accountName, loadPeople, personName, toldApart } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { readable } from "../state/readable.ts";
import { caughtSince, hourlyOf, howOf, isLevel, keptIn, lately, seconds, standing, subjectOf, told, type AlertDb, type Caught, type IncidentDb } from "./alerts.ts";
import { dt, HttpError, scopeOf } from "./http.ts";
import { titleOf } from "./issues.ts";
import { markers } from "./markers.ts";
import { openWork } from "./open-runs.ts";
import { queueFile } from "./queue-file.ts";
import { aboutOf } from "./runs.ts";
import type { IssueDb } from "./reliability.ts";
import { statusInfo, statusModel } from "./status.ts";

const MINUTE = 60_000;
const DAY = 86_400_000;
/** As many days as an alert says of itself. */
const KEPT = 30;
const MOST = 2000;

const aboutAlert = ({ id, name, rule: text, value }: Pick<AlertDb, "id" | "name" | "rule" | "value">) => {
  const rule = JSON.parse(text) as AlertRule;
  const { kind, watches, measure, mono } = subjectOf(rule.when);
  return { alert: id, name, kind, watches, mono, measure, unit: rule.unit ?? "", /** What it measures now. */ value, line: rule.below ?? rule.above ?? null, under: rule.below !== undefined };
};

/** Every time something fired in the last thirty days, the newest first, with what was done. */
export function incidentList(now = Date.now()) {
  const alerts = new Map(readable().query<AlertDb, []>("SELECT * FROM alerts").all().map((one) => [one.id, { ...aboutAlert(one), against: one.state === "firing" ? howOf(one, now) : null }]));
  return [...caughtSince(now - KEPT * DAY)]
    .flatMap(([id, fired]) => { const about = alerts.get(id); return about ? fired.map((one) => ({ ...one, ...about })) : []; })
    .toSorted((a, b) => Number(b.to === null) - Number(a.to === null) || b.from - a.from)
    .slice(0, MOST);
}
export type IncidentRow = ReturnType<typeof incidentList>[number];

export type Happened = { at: number; what: "began" | "ended" | "told" | "public" | "work" | "release" | "cause"; who?: string; says: string; /** What they wrote. */ note?: string };
export type Affected =
  | { kind: "runs"; queue: string; total: number; rows: { id: string; about: string; customer: string; since: number }[] }
  | { kind: "customers"; total: number; rows: { id: string; customer: string; errors: number; last: number }[] }
  | { kind: "requests"; total: number; rows: { id: string; customer: string; method: string; route: string; at: number; took: number }[] };

/** One time an alert fired: what is behind it, who it hits, and what people did, minute by minute. */
export async function incidentPage({ id }: { id: number }, now = Date.now()) {
  const incident = readable().query<IncidentDb, [number]>("SELECT * FROM incidents WHERE id = ?").get(id);
  const alert = incident && readable().query<AlertDb, [string]>("SELECT * FROM alerts WHERE id = ?").get(incident.alert_id);
  if (!incident || !alert) throw new HttpError(404, "This incident is gone.");
  const rule = JSON.parse(alert.rule) as AlertRule;
  const { started: from, ended: to } = incident;
  const until = to ?? now;
  const env = config.alertEnvironment;
  // The last window before it fired is where it went wrong.
  const wrong = from - Math.max(5 * MINUTE, seconds(rule.window) * 1000);
  await loadPeople();
  const all = caughtSince(now - 180 * DAY, alert.id).get(alert.id) ?? [];
  const measured = courseOf(alert, rule, { from, to, now }).catch(() => null);
  // As far back as what is drawn over them: their counts are those of its strip.
  const since = measured.then((seen) => Math.min(wrong, seen?.strip ? seen.start : wrong));
  const [{ against, after }, course, behind, errors, affected, near, past] = await Promise.all([
    standing(alert, now, all),
    measured,
    to ? null : queueBehind(rule.when, env, now),
    since.then((first) => errorsBehind(rule.when, env, { first, from: wrong, to: until })),
    since.then((first) => affectedBy(rule, env, first, until, to === null)),
    markers({ env, from: from - 60 * MINUTE, to: until }).catch(() => []),
    // An alert that is over lists who was past its line when it fired: at the end nobody was.
    pastOf(rule, env, { at: to === null ? now : from }),
  ]);
  const self = all.find((one) => one.id === id) ?? { id, from, to, top: incident.peak, right: false, did: "", who: "" };
  const page = publicSide(alert.id, incident);
  const shown = told();
  const names = [rule.notify ?? []].flat();
  const reached = shown.filter(({ name }) => names.includes(name));
  // One release goes out service by service: once is enough.
  const released = [...new Map(near.toSorted((a, b) => b.at - a.at).map((one) => [one.kind === "release" ? one.version : `${one.title} ${one.at}`, { at: one.at, what: "release", says: one.kind === "release" ? `Release ${shortRelease(one.version)}` : one.title } satisfies Happened])).values()];
  const happened: Happened[] = [
    ...released,
    { at: from, what: "began", says: "" },
    ...(incident.notified ? [{ at: from, what: "told", says: (reached.length ? reached : shown).map(({ name }) => name).join(", ") } satisfies Happened] : []),
    ...(behind?.queue.blocker ? [{ at: behind.queue.blocker.since, what: "cause", says: behind.queue.blocker.kind === "worker" ? `${behind.queue.blocker.name} stops answering` : `${behind.queue.blocker.name} refuses, ${behind.queue.blocker.why}` } satisfies Happened] : []),
    ...readable().query<{ at: number; actor: string; action: string; note: string | null }, [number]>("SELECT at, actor, action, note FROM incident_activity WHERE incident_id = ? ORDER BY at, id").all(id).map(({ at, actor, action, note }): Happened => ({ at, what: "work", who: actor, says: `${action[0]!.toLowerCase()}${action.slice(1)}`, ...(note && { note }) })),
    ...page.updates.map(({ at, author, message }): Happened => ({ at, what: "public", who: author ?? undefined, says: message })),
    ...(to ? [{ at: to, what: "ended", says: "" } satisfies Happened] : []),
  ];
  return {
    ...aboutAlert(alert), id, from, to, now, top: incident.peak, value: to ? null : alert.value, owner: incident.owner, team: teamOf(rule.when),
    /** A verdict is about the last time it fired. */
    last: all.at(-1)?.id === id, right: self.right, quietUntil: (alert.quiet_until ?? 0) > now ? alert.quiet_until : null,
    against, after, /** The metric it reads, by its own name. */ metric: rule.when.source === "metric" && ["Average", "Highest", "Latest"].includes(subjectOf(rule.when).measure) ? rule.when.name : "", /** Whom it tells. */ tells: (names.length ? names : shown.map(({ name }) => name)),
    course, behind, errors, affected, past: past && { ...past, rows: apart(past.rows.slice(0, ROWS).map((row) => named(row, past.of))) }, page,
    happened: happened.map((one, i) => ({ one, i })).toSorted((a, b) => b.one.at - a.one.at || b.i - a.i).map(({ one }) => one),
    before: all.filter((one): one is Caught => one.id !== id && one.from < from),
  };
}
export type IncidentPage = Awaited<ReturnType<typeof incidentPage>>;

/** A customer or a person goes by a name here, for who may know it. The id opens their page. */
function named({ by, name, value, counted }: PastGroup, of: readonly string[]) {
  const [field, label] = [of.length === 1 ? of[0] : "", Object.values(by)[0]];
  if (!label) return { name, value, counted, opens: null };
  if (field === "account") return { name: accountName(label) || name, value, counted, opens: { of: "accounts", id: label } as const };
  if (field === "user") return { name: personName(label) || name, value, counted, opens: { of: "people", id: label } as const };
  return { name, value, counted, opens: field === "kind" || field === "host" ? ({ of: field, id: label } as const) : null };
}

const apart = <Row extends { name: string; opens: { id: string } | null }>(rows: readonly Row[]) => toldApart(rows.map((row) => ({ row, id: row.opens?.id ?? "", label: row.name }))).map(({ row, label }) => ({ ...row, name: label }));

/** The rows that a question counts, and what of them went wrong. */
const asked = (when: AlertWhen) => (when.source === "question" || when.source === "budget" ? inKeys(when.ask) : null);
const jobIn = (when: AlertWhen) => { const from = asked(when)?.from; return from?.startsWith("job:") ? from.slice("job:".length) : undefined; };
const queueOf = (when: AlertWhen) => jobIn(when) ?? (when.source === "oldest-due" || when.source === "task-failure-rate" ? when.kind : when.source === "absence" ? when.taskKind : when.source === "metric" ? when.attributes?.["task.kind"] : undefined);

/** Its queue now, with who is in the way. */
async function queueBehind(when: AlertWhen, env: string, now: number) {
  const kind = queueOf(when);
  if (!kind) return null;
  // A question may name a job that never ran here.
  const file = await queueFile({ env, from: now - 60 * MINUTE, to: now, kind }).catch((error: unknown) => { if (error instanceof HttpError) return null; throw error; });
  if (!file) return null;
  const { queue, worker, provider } = file;
  return { queue: { id: queue.id, noun: queue.noun, jam: queue.jam, blocker: queue.blocker }, worker, provider };
}

const TIME = "Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String}";
/** The work this alert counts, as rows of the logs. */
type Work = { sql: string; params: Record<string, string>; /** Which of them went wrong. */ failed: string; /** What those are called. */ says: string };
const requests = (route = "", method = ""): Work => ({ sql: "Kind = 'request' AND ({route:String} = '' OR (Route = {route:String} AND Method = {method:String}))", params: { route, method }, failed: "Status >= 500", says: "Failed requests" });
const runs = (kind = "", starts = ""): Work => ({ sql: "Kind = 'task' AND ({kind:String} = '' OR TaskKind = {kind:String}) AND startsWith(TaskKind, {starts:String})", params: { kind, starts }, failed: "Outcome = 'failed'", says: "Failed runs" });
function workOf(when: AlertWhen): Work | null {
  switch (when.source) {
    case "request-error-rate": return requests(when.route, when.method);
    case "route-p95": return { ...requests(when.route, when.method), says: "Slow requests" };
    case "task-failure-rate": return runs(when.kind);
    case "new-error": return { sql: "Fingerprint != ''", params: {}, failed: "1", says: "Errors" };
    case "question":
    case "budget": return workAsked(when);
    default: return null;
  }
}
/** A question that keeps some of the requests or the runs by more than their name is not one that these rows answer. */
function workAsked(when: AlertWhen): Work | null {
  const { from, where = [] } = asked(when)!;
  const [only, ...more] = where as Record<string, unknown>[];
  if (more.length) return null;
  if (from === "all:jobs" && only) {
    const { job, ...rest } = only as { job?: string | { startsWith?: string } };
    if (!job || Object.keys(rest).length) return null;
    return typeof job === "string" ? runs(job) : job.startsWith ? runs("", job.startsWith) : null;
  }
  if (only) return null;
  if (from === "all:jobs") return runs();
  if (from === "all:requests") return requests();
  if (from.startsWith("job:")) return runs(from.slice("job:".length));
  const [, method, route] = /^route:([A-Z]+) (.+)$/.exec(from) ?? [];
  return route ? requests(route, method) : null;
}

const HOUR = 60 * MINUTE;
type Strip = { label: string; start: number; step: number; values: number[]; bad: boolean };
/** What it measures against its limit, from a while before it fired, and under it how many went wrong at the same hours. A share to keep is drawn as it stood at each hour, over the days it is kept. */
async function courseOf({ id, value }: Pick<AlertDb, "id" | "value">, rule: AlertRule, { from, to, now }: { from: number; to: number | null; now: number }) {
  const until = to ?? now;
  const kept = keptIn(rule);
  if (kept && rule.when.source === "budget") {
    const hourly = await hourlyOf(kept.ask, kept.over, now);
    const { start, step, values } = failedOver(hourly);
    const first = Math.max(0, values.findIndex((one) => one !== null));
    const late = hourly.counted.length - values.length + first;
    const days = Math.round(hourly.window / HOUR);
    const add = (all: readonly number[]) => all.slice(-days).reduce((sum, one) => sum + one, 0);
    return {
      start: start + first * step, step, values: values.slice(first).map((one) => (one === null ? null : 100 - one)), goal: rule.when.keep, isLeast: true, unit: "%",
      strip: { label: workOf(rule.when)?.says ?? "Failed", start: start + first * step, step, values: hourly.failed.slice(late), bad: true } as Strip | null,
      /** How many may fail over the whole of it, and how many did. */
      budget: { may: Math.floor((add(hourly.counted) * (100 - rule.when.keep)) / 100), failed: add(hourly.failed) } as { may: number; failed: number } | null,
    };
  }
  const goal = rule.below ?? rule.above;
  if (goal === undefined) return null;
  const { start, step, values } = await lately(rule, from - Math.max(60 * MINUTE, Math.min(DAY, (until - from) / 2)), to ? Math.min(now, to + 30 * MINUTE) : now, id, to ? null : value);
  if (values.every((one) => one === null)) return null;
  return { start, step, values: isLevel(rule) ? held(values, step) : values, goal, isLeast: rule.below !== undefined, unit: rule.unit ?? "", strip: await stripOf(rule, { start, step, many: values.length }).catch(() => null), budget: null };
}
/** A level is sent every few minutes, and stands until it is sent again: longer than ten minutes without one, nobody knows. */
function held(values: readonly (number | null)[], step: number): (number | null)[] {
  let [last, seen] = [null as number | null, 0];
  return values.map((value, i) => { if (value !== null) [last, seen] = [value, i]; return (i - seen) * step < 10 * MINUTE ? last : null; });
}
/** How many went wrong in each of about forty moments. For a queue whose oldest waits, what went through. */
async function stripOf({ when, above }: AlertRule, { start, step, many }: { start: number; step: number; many: number }): Promise<Strip | null> {
  const [work, waits] = [workOf(when), when.source === "oldest-due"];
  const count = when.source === "oldest-due" ? { ...runs(when.kind), failed: "Outcome != 'failed'", says: "Finished runs" } : work && (when.source === "route-p95" ? { ...work, failed: "DurationMs > {above:Float64}" } : work);
  if (!count) return null;
  const long = Math.max(MINUTE, Math.ceil((step * many) / 40 / MINUTE) * MINUTE);
  const values = Array<number>(Math.ceil((step * many) / long)).fill(0);
  for (const { slot, n } of await query<{ slot: number; n: number }>(`SELECT intDiv(toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) - {start:Int64}, {long:Int64}) AS slot, countIf(${count.failed}) AS n FROM logs WHERE ${TIME} AND ${count.sql} GROUP BY slot`, { params: { ...count.params, env: config.alertEnvironment, from: dt(start), to: dt(start + step * many), start, long, above: above ?? 0 } }))
    if (Number(slot) >= 0 && Number(slot) < values.length) values[Number(slot)] = Number(n);
  return { label: count.says, start, step: long, values, bad: !waits };
}

const [FEW, BARS] = [6, 24];
/** The errors in that work while it fired, the most frequent first. An alert on time has none to show. They are counted since `first`, and drawn from where it went wrong to its end: the hours before would press all of it into the last bar. */
async function errorsBehind(when: AlertWhen, env: string, { first, from, to }: { first: number; from: number; to: number }) {
  const work = when.source === "route-p95" ? null : workOf(when);
  if (!work) return [];
  const rows = await query<{ fp: string; name: string; message: string; n: number; last: number; slots: [slots: number[], times: number[]] }>(
    `SELECT ${issueSql(env)} AS fp, any(if(LogAttributes['error.name'] != '', LogAttributes['error.name'], LogAttributes['taskOutcome.code'])) AS name, argMax(LogAttributes['error.message'], Timestamp) AS message, ${TIMES} AS n, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS last, sumMapIf([toUInt8(least(${BARS - 1}, intDiv(toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) - {start:Int64}, {step:Int64})))], [toUInt32(1)], toDateTime64(Timestamp, 3) >= toDateTime64({drawn:String}, 3)) AS slots FROM logs WHERE ${TIME} AND ${work.sql} AND Fingerprint != '' GROUP BY fp ORDER BY n DESC LIMIT ${FEW}`,
    { params: { ...work.params, env, from: dt(first), to: dt(to), drawn: dt(from), start: from, step: Math.max(1, Math.ceil((to - from) / BARS)) } },
  );
  // The words that the issue has on its own page. One that has none left is known by its code.
  const known = new Map(readable().query<IssueDb, string[]>(`SELECT * FROM issues WHERE environment = ? AND fingerprint IN (${rows.map(() => "?").join()})`).all(env, ...rows.map(({ fp }) => fp)).map((one) => [one.fingerprint, one]));
  return rows.map(({ name, message, slots: [slots, times], ...row }) => ({ ...row, /** How often, from where it went wrong to its end. */ bars: Array.from({ length: BARS }, (_, i) => Number(times[slots.indexOf(i)] ?? 0)), title: titleOf(known.get(row.fp) ?? { name, message }) || titleOf({ name, message }) || "Failed" }));
}

const ROWS = 200;
/** Who or what it hits: what waits, the customers whose work failed, or the slowest answers. */
async function affectedBy(rule: AlertRule, env: string, from: number, to: number, ongoing: boolean): Promise<Affected | null> {
  const { when } = rule;
  const params = { env, from: dt(from), to: dt(to) };
  const work = workOf(when);
  if (when.source === "route-p95" && work) {
    const slower = rule.above ?? 0;
    const rows = await query<{ id: string; account: string; method: string; route: string; at: number; took: number; total: number }>(`SELECT TraceId AS id, AccountId AS account, Method AS method, Route AS route, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, DurationMs AS took, count() OVER () AS total FROM logs WHERE ${TIME} AND ${work.sql} AND DurationMs > {slower:Float64} ORDER BY took DESC LIMIT ${ROWS}`, { params: { ...params, ...work.params, slower } });
    return rows.length ? { kind: "requests", total: Number(rows[0]!.total), rows: rows.map(({ account, total: _total, ...row }) => ({ ...row, customer: accountName(account) })) } : null;
  }
  if (work) {
    const rows = await query<{ id: string; errors: number; last: number; total: number }>(`SELECT AccountId AS id, count() AS errors, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS last, count() OVER () AS total FROM logs WHERE ${TIME} AND ${work.sql} AND (${work.failed}${work.sql.startsWith("Kind = 'request'") ? "" : " OR Fingerprint != ''"}) AND AccountId != '' GROUP BY id ORDER BY errors DESC, last DESC LIMIT ${ROWS}`, { params: { ...params, ...work.params } });
    return rows.length ? { kind: "customers", total: Number(rows[0]!.total), rows: toldApart(rows.map(({ total: _total, ...row }) => ({ ...row, label: accountName(row.id) || row.id }))).map(({ label, ...row }) => ({ ...row, customer: label })) } : null;
  }
  const kind = queueOf(when);
  if (!kind || !ongoing || when.source === "absence") return null;
  // The run a silent worker holds waits like the others.
  const { runs, depths } = await openWork(scopeOf({ env, from: to - DAY, to }), { kind });
  const waiting = runs.filter((run) => run.state === "waiting" || isHeld(run)).toSorted((a, b) => a.since - b.since);
  return waiting.length ? { kind: "runs", queue: kind, total: (depths.get(kind)?.waiting ?? 0) + waiting.filter(isHeld).length, rows: waiting.slice(0, ROWS).map(({ id, key, accountId, since }) => ({ id, about: aboutOf(key), customer: accountName(accountId), since })) } : null;
}

type Said = { id: number; title: string; resolved: number | null; monitors: string; started: number };
/** What customers read about it: an incident of the status page that names this alert at the same time. */
function publicSide(alert: string, { started, ended }: Pick<IncidentDb, "started" | "ended">) {
  const { isPublic } = statusInfo();
  const near = readable().query<Said, [number, number]>("SELECT id, title, resolved, monitors, started FROM status_incidents WHERE started <= ? AND coalesce(resolved, 9e15) >= ? ORDER BY started DESC").all(ended ?? Date.now(), started);
  const mine = near.find(({ monitors }) => (JSON.parse(monitors) as string[]).includes(`alert:${alert}`));
  const updates = mine ? readable().query<{ state: string; message: string; at: number; author: string | null }, [number]>("SELECT state, message, at, author FROM status_updates WHERE incident_id = ? ORDER BY at").all(mine.id) : [];
  const { components, overall } = statusModel();
  return { isPublic, overall, parts: components.map(({ key, name }) => ({ key, name })), said: mine ? { id: mine.id, title: mine.title, over: mine.resolved !== null, at: updates[0]?.at ?? mine.started } : null, updates };
}
