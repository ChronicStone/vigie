import { ownNames } from "../lib/own-names.ts";
import type { AskJson } from "../../sdk/json/index.ts";
import type { AlertRule, AlertWhen } from "../../sdk/v1.ts";
import { type Doer } from "../access/types.ts";
import { anomalyBaseline, inQuietHours, sigmaLine, silentSince, syncCodeAlerts, valuesBetween } from "../alerts.ts";
import { asksOf } from "../answers/log-ask.ts";
import { askOfMetric, type Received } from "../answers/measures.ts";
import { toldBy, triggersOf } from "../triggers/model.ts";
import { type Session, standsAt } from "../triggers/sessions.ts";
import { appliedChannels } from "../definitions/channels.ts";
import { teamOf } from "../definitions/known.ts";
import { definitionsOf } from "../definitions/store.ts";
import { type Hourly, type Measured, wouldFire } from "../answers/would-fire.ts";
import { inQuestion, insideOf, keptOf } from "../definitions/as-code.ts";
import { config } from "../config.ts";
import { channelsFor, unreached } from "../sending.ts";
import { isUnder, type Seen, waitsFor } from "../definitions/watching.ts";
import { followed } from "../definitions/followed.ts";
import { registry } from "../extensions/index.ts";
import { query } from "../lib/clickhouse.ts";
import { lastVerdict, saveVerdict, undoVerdict } from "../mcp/verdicts.ts";
import { audit } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { type Address, foundOf, hostOf, monitorOf, watchedIn } from "../state/addresses.ts";
import { DOWN_METRIC, type Heartbeat, planOf } from "../state/heartbeats.ts";
import { runsWatched } from "./heartbeats.ts";
import { inFull } from "./made-metrics.ts";
import { type Against, againstOf, type Checked, isClocked, isHeartbeat, planWords, saidAfter, sortOf, spentBy, type Stands, standsOf } from "./alert-standing.ts";
import { type Objective, unwatched } from "./objectives.ts";
import { dt, HttpError, type Actor } from "./http.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { aboutAsked, type Drawn, measuredBy } from "../lib/asked.ts";
import { limitInside, shareKept } from "../definitions/carried.ts";
import { projectHere, toChange } from "./place.ts";
import { checkTypedRule, slos } from "./reliability.ts";

const MINUTE = 60_000;
const DAY = 86_400_000;
/** How far back an alert is drawn, and judged. */
const DAYS = 30;

export type AlertDb = { id: string; project_id: string; name: string; rule: string; managed_in: "code" | "app"; paused: number; state: "ok" | "firing"; value: number | null; since: number | null; last_checked: number | null; error: string | null; /** Since when it cannot be read at all. */ unchecked_since: number | null; quiet_until: number | null; /** What the last check found beside its value. */ seen: string | null };
export type IncidentDb = { id: number; alert_id: string; started: number; ended: number | null; peak: number | null; headline: string | null; notified: number; owner: string | null };
type ActDb = { id: number; incident_id: number; at: number; actor: string; action: string; note: string | null };

const defined = () => definitionsOf(projectHere() ?? DEFAULT_PROJECT);
/** What an alert is about: the shape of its icon, the thing it watches, and which of its measures. */
function asked(ask: Parameters<typeof aboutAsked>[0]) {
  const { flows, signals } = defined().manifest;
  return aboutAsked(ask, (from) => followed().find(({ id }) => id === from)?.title ?? flows[from]?.title ?? signals[from]?.title);
}

/** "Orders paid": all of what has a name is counted by its name. A part of it is not all of them. */
function countOf({ from, where, measure = "count", dividedBy, minus }: AskJson): string | undefined {
  if (measure !== "count" || where?.length || dividedBy || minus) return undefined;
  const { app: { jobs, routes }, manifest: { signals } } = defined();
  const [sort, name] = [from.slice(0, from.indexOf(":")), from.slice(from.indexOf(":") + 1)];
  return signals[from]?.title ?? (sort === "job" ? jobs[name] : sort === "route" ? routes[name] : undefined)?.label;
}

export type AlertKind = Drawn | "issue" | "clock" | "worker";
export function subjectOf(when: AlertWhen): { kind: AlertKind; watches: string; /** It is named in code: a route, a queue, a metric. */ mono?: true; measure: string } {
  const route = (one: { method?: string; route?: string }) => (one.route ? { watches: [one.method, one.route].filter(Boolean).join(" "), mono: true as const } : { watches: "Every route" });
  const queue = (kind?: string) => ({ kind: "queue" as const, ...(kind ? { watches: kind, mono: true as const } : { watches: "Every queue" }) });
  switch (when.source) {
    case "task-failure-rate":
      return { ...queue(when.kind), measure: "Failed runs" };
    case "oldest-due":
      return { ...queue(when.kind), measure: "Oldest waiting" };
    case "absence":
      return { ...queue(when.taskKind), measure: "Runs" };
    case "request-error-rate":
      return { kind: "service", ...route(when), measure: "Server errors" };
    case "route-p95":
      return { kind: "service", ...route(when), measure: "Response time, p95" };
    case "log-count":
      return { kind: "logs", ...(asksOf(when) ? { watches: asksOf(when), mono: true as const } : { watches: when.level ? "Every service" : "Every log" }), measure: when.level ? `Lines, ${when.level.replaceAll(",", " and ")}` : "Lines" };
    case "new-error":
      return { kind: "issue", watches: "New errors", measure: "New kinds" };
    case "metric": {
      if (when.name === DOWN_METRIC) return { kind: "clock", watches: when.attributes?.heartbeat ?? "Every heartbeat", measure: "Late or failed" };
      const { "task.kind": task, ...rest } = when.attributes ?? {};
      if (task && when.name.startsWith(config.taskMetrics)) return { ...queue(task), measure: when.name.endsWith(".backlog") ? "Waiting" : "Oldest waiting" };
      const only = Object.values(rest).join(", ");
      return { kind: when.name.startsWith("db.") ? "database" : when.name.startsWith("http.") ? "service" : /^(process|v8|nodejs)\./.test(when.name) ? "worker" : "chart", ...(only ? { watches: only, mono: true as const } : { watches: when.name.startsWith("db.") ? "Every database" : "Every service" }), measure: when.agg === "avg" || !when.agg ? "Average" : when.agg === "max" ? "Highest" : "Latest" };
    }
    case "slo-burn":
      return { ...((kept) => (kept ? asked(kept.ask) : { kind: "service" as const, watches: "SQL" }))(shareKept(when.slo)), measure: "Budget burn" };
    case "rule-violation": {
      const entry = (registry.catalog.rules!.find(({ id }) => id === when.rule) ?? limitInside(when.rule))?.entry;
      return { ...(entry?.taskKind ? queue(entry.taskKind) : { kind: "service", ...route(entry ?? {}) }), measure: "Times broken" };
    }
    case "sql":
      return { kind: "database", watches: "A query", measure: "Result" };
    case "address":
      return { kind: "browser", watches: hostOf(when.url), mono: true, measure: "No good answer" };
    case "question":
      return { ...asked(when.ask), measure: countOf(when.ask) ?? measuredBy(when.ask) };
    case "budget":
      return { ...asked(when.ask), measure: "Budget used" };
    case "late":
      return { ...asked(when.runs), kind: "clock", measure: "Minutes late" };
  }
}

const lineOf = async (rule: AlertRule) => (rule.sigma ? ((await anomalyBaseline(rule, config.alertEnvironment).catch(() => null))?.line ?? null) : (rule.below ?? rule.above ?? null));
/** Nothing sent means zero for a count, and nothing known for a level or a duration. */
const COUNTS = new Set<AlertWhen["source"]>(["task-failure-rate", "absence", "request-error-rate", "log-count", "new-error"]);
/** These add up over the window. Half a window holds half of it, so the one being filled says nothing yet. */
const ADDS_UP = new Set<AlertWhen["source"]>(["absence", "log-count", "new-error"]);
export const isLevel = (rule: AlertRule) => rule.when.source === "address" || rule.when.source === "metric" || rule.when.source === "oldest-due";
export const seconds = (window: string | undefined) => (window ? (Number.parseInt(window) || 0) * ({ s: 1, m: 60, h: 3600, d: 86400 }[window.at(-1)!] ?? 1) : 0);

/** Too few requests to say how long they take reads as 0. */
const known = (rule: AlertRule, value: number) => (rule.when.source === "route-p95" && value === 0 ? null : Math.round(value * 1000) / 1000);

/** SQL that never cuts time in steps says one number: what is true now. */
const isNowOnly = ({ when }: AlertRule) => when.source === "sql" && !when.sql.includes("{step:");

/** When the first line after this came, whatever it says. */
async function heardSince(from: number) {
  const [row] = await query<{ n: number; first: number }>("SELECT count() AS n, toUnixTimestamp64Milli(toDateTime64(min(Timestamp), 3)) AS first FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3)", { params: { env: config.alertEnvironment, from: dt(from) }, timeout: 10 });
  return Number(row?.n) ? Number(row!.first) : from;
}

/** Thirty days of what an alert measures, one value for each of its windows. */
async function measured(rule: AlertRule, now: number, id = ""): Promise<Measured> {
  const step = Math.max(300, seconds(rule.window));
  // On the clock, as ClickHouse cuts them.
  const start = Math.ceil((now - DAYS * DAY) / (step * 1000)) * step * 1000;
  const count = Math.ceil((now - start) / (step * 1000));
  if (rule.when.source === "slo-burn" || rule.when.source === "rule-violation" || isNowOnly(rule)) return { start, step: step * 1000, values: [] };
  const rows = await valuesBetween(rule.when, { from: start, to: now, step }, config.alertEnvironment, id);
  const values = Array<number | null>(count).fill(null);
  let first = count;
  for (const { t, v } of rows) {
    const slot = Math.floor((Number(t) - start) / (step * 1000));
    if (slot >= 0 && slot < count) values[slot] = known(rule, Number(v));
    first = Math.min(first, Math.max(0, slot));
  }
  // Before the first line that says it there were none: a zero, as far back as anything was heard. The first one is worth knowing.
  if (rule.when.source === "log-count" || rule.when.source === "new-error") first = Math.min(first, Math.max(0, Math.floor((await heardSince(start) - start) / (step * 1000))));
  if (COUNTS.has(rule.when.source)) for (let slot = first; slot < count; slot++) values[slot] ??= 0;
  // The window being filled is smaller than the others: no traffic yet is not silence.
  if (values.length && COUNTS.has(rule.when.source)) values[count - 1] = null;
  return { start, step: step * 1000, values, ...(values.every((value) => value === null) && (await cameAndWaits(rule, { from: start, to: now, step })) && { few: waitsFor(rule.when)! }) };
}
/** Events came, and never as many in one window as the alert asks for: it waits, which is not the same as nothing to measure. */
async function cameAndWaits({ when }: AlertRule, period: { from: number; to: number; step: number }) {
  return waitsFor(when) !== null && when.source === "question" && (await valuesBetween({ ...when, atLeast: 1 }, period, config.alertEnvironment)).length > 0;
}

/** The window being filled says little of a rate or a count: it ends on what the alert says now, over a whole window. */
export const endsOn = (rule: AlertRule, values: (number | null)[], says: number | null) => (says === null || !values.length || isLevel(rule) ? values : values.with(-1, says));

/** The last hours, closer: what someone looks at while it fires. `says`: its value now. */
export async function lately(rule: AlertRule, from: number, now: number, id = "", says: number | null = null): Promise<Measured> {
  // A level is read every minute. A rate or a count only means something over the length of its window.
  const step = Math.max(60, isLevel(rule) ? Math.floor((now - from) / 1000 / 120) : seconds(rule.window)) * 1000;
  const start = Math.floor(Math.min(from, now - 12 * step) / step) * step;
  const values = Array<number | null>(Math.floor((now - start) / step) + 1).fill(null);
  if (rule.when.source === "slo-burn" || rule.when.source === "rule-violation" || isNowOnly(rule)) return { start, step, values: [] };
  for (const { t, v } of await valuesBetween(rule.when, { from: start, to: now, step: step / 1000 }, config.alertEnvironment, id)) {
    const slot = Math.floor((Number(t) - start) / step);
    if (slot >= 0 && slot < values.length) values[slot] = known(rule, Number(v));
  }
  if (COUNTS.has(rule.when.source)) values.forEach((value, slot) => { values[slot] = value ?? 0; });
  if (ADDS_UP.has(rule.when.source)) values[values.length - 1] = null;
  return { start, step, values: endsOn(rule, values, says) };
}

export type Caught = {
  id: number; from: number; to: number | null; top: number | null;
  /** Someone took it, wrote about it, or said it was right. */
  right: boolean;
  /** Who has it. */
  owner: string | null;
  /** What was done about it, and who did. */
  did: string; who: string;
};

const TOOK = "Took it";
/** Every time these alerts fired since then, the oldest first, with what people did about it. */
export function caughtSince(from: number, alert?: string): Map<string, Caught[]> {
  const only = alert === undefined ? "" : " AND alert_id = ?";
  const more = alert === undefined ? [] : [alert];
  const rows = readable().query<IncidentDb, (number | string)[]>(`SELECT * FROM incidents WHERE (started >= ? OR ended IS NULL)${only} ORDER BY started`).all(from, ...more);
  const acts = Map.groupBy(readable().query<ActDb, (number | string)[]>("SELECT * FROM incident_activity WHERE at >= ? ORDER BY at, id").all(from), ({ incident_id }) => incident_id);
  const said = Map.groupBy(readable().query<{ target: string; verdict: string; note: string; author_name: string; at: number }, [number]>("SELECT target, verdict, note, author_name, at FROM verdicts WHERE kind = 'alert' AND undone_at IS NULL AND at >= ? ORDER BY at, id").all(from), ({ target }) => target);
  const all = new Map<string, Caught[]>();
  for (const [id, fired] of Map.groupBy(rows, ({ alert_id }) => alert_id)) {
    const words = said.get(id) ?? [];
    all.set(id, fired.map((row, i) => {
      const next = fired[i + 1]?.started ?? Infinity;
      const word = words.findLast(({ at }) => at >= row.started && at < next);
      const did = acts.get(row.id) ?? [];
      const wrote = did.findLast(({ note }) => note);
      const acted = did.at(-1);
      const right = word ? word.verdict !== "expected" : did.length > 0 || row.owner !== null;
      return { id: row.id, from: row.started, to: row.ended, top: row.peak, right, owner: row.owner, did: wrote?.note ?? word?.note ?? (word?.verdict === "expected" ? "Expected" : (acted?.action ?? (row.owner ? TOOK : ""))), who: wrote?.actor ?? word?.author_name ?? acted?.actor ?? row.owner ?? "" };
    }));
  }
  return all;
}

const beatOf = ({ id, rule }: Pick<AlertDb, "id"> & { rule: AlertRule }) => (isHeartbeat(rule.when) ? (readable().query<Heartbeat, [string]>("SELECT * FROM heartbeats WHERE alert_id = ?").get(id) ?? undefined) : undefined);
const seenOf = ({ seen }: AlertDb) => (seen === null ? null : (JSON.parse(seen) as Seen));
/** How its last check stands against its limit. `usual`: what a limit far from the usual is measured from. */
export function howOf(alert: AlertDb, now: number, usual: Checked["usual"] = null): Against {
  const rule = JSON.parse(alert.rule) as AlertRule;
  return againstOf({ rule, value: alert.value, last_checked: alert.last_checked, seen: seenOf(alert), usual, beat: beatOf({ id: alert.id, rule }) }, now);
}
/** What an alert is, and how it stands against its limit: the same for its row, its rail and its page. */
export async function standing(alert: AlertDb, now: number, caught: readonly Caught[], triggers = triggersOf(alert.project_id)) {
  const rule = JSON.parse(alert.rule) as AlertRule;
  const { watches, ...subject } = subjectOf(rule.when);
  const sort = sortOf(rule.when);
  const usual = rule.sigma ? await anomalyBaseline(rule, config.alertEnvironment).catch(() => null) : null;
  const [beat, found] = [beatOf({ id: alert.id, rule }), howOf(alert, now, usual)];
  const against: Against = found.now === null && (found.why === "none" || found.why === "few") && alert.error !== null ? { ...found, why: "unknown" } : found;
  const [paused, firing] = [alert.paused === 1, alert.state === "firing" && alert.paused === 0];
  const stands = standsOf({ paused, firing, unchecked: alert.unchecked_since !== null, watched: true, sort, against, clocked: isClocked(rule.when) });
  return { id: alert.id, name: alert.name, ...subject, only: beat ? planWords(planOf(beat)) : watches, sort, stands, against, after: saidAfter(rule.when, against.noun), clocked: isClocked(rule.when), since: alert.since, /** It fires, and nothing measures it any more: since when. */ silent: paused ? null : await silentSince(alert, rule, now), ...around(alert, rule, caught, triggers) };
}
/** What stands beside it, counted: so its rail is drawn whole before what is in it came. */
function around(alert: AlertDb, rule: AlertRule, caught: readonly Caught[], triggers: ReturnType<typeof triggersOf>) {
  const [names, over, open] = [toldBy(alert, rule, triggers), caught.filter(({ to }) => to !== null), caught.findLast(({ to }) => to === null)];
  return {
    open: open ? { id: open.id, from: open.from, owner: open.owner } : null,
    quietUntil: (alert.quiet_until ?? 0) > Date.now() ? alert.quiet_until : null,
    /** How many times it fired in thirty days and is over, and how many of them somebody acted on. */
    over: over.length, right: over.filter(({ right }) => right).length,
    /** How many people and agents it tells. */
    tells: (names === null ? 0 : channelsFor(alert.project_id, names).length) + startsOf(alert.id, triggers).length,
    speed: seenOf(alert)?.speed ?? null,
    error: alert.error,
  };
}
export type AlertRow = Awaited<ReturnType<typeof standing>> & { /** An objective or a rule of the code that no alert watches: nobody is told. */ untold?: true };

const ORDER: Record<Stands, number> = { firing: 0, untold: 1, close: 2, unchecked: 3, quiet: 4, paused: 5 };
/** Work that waits, does not run, or an address that does not answer: nothing goes on until somebody comes. */
const stopsWork = ({ when }: AlertRule) => when.source === "oldest-due" || when.source === "absence" || when.source === "late" || when.source === "address" || isHeartbeat(when) || (when.source === "metric" && when.attributes?.["task.kind"] !== undefined);
/** The queue it watches, when it watches one. */
export function queueWatched(when: AlertWhen): string | undefined {
  const { kind, watches, mono } = subjectOf(when);
  return kind === "queue" && mono && !/[*,]| [/−] /.test(watches) ? watches : undefined;
}
/** The alerts that fire now on one queue, the first that did on top. */
export const firingOn = (queue: string) =>
  readable().query<{ name: string; rule: string; incident: number; since: number }, []>("SELECT a.name, a.rule, i.id AS incident, i.started AS since FROM alerts a JOIN incidents i ON i.alert_id = a.id AND i.ended IS NULL WHERE a.state = 'firing' AND a.paused = 0 ORDER BY i.started").all()
    .flatMap(({ rule, ...one }) => (queueWatched((JSON.parse(rule) as AlertRule).when) === queue ? [one] : []));

/** Every alert, and what the code keeps with no alert on it. Those that fire first: what stops work before what is slow or fails, then the furthest past its limit. Then the nearest to their limit. The others stay where they are. */
export async function alertList(now = Date.now()): Promise<AlertRow[]> {
  syncCodeAlerts();
  const caught = caughtSince(now - DAYS * DAY);
  const alerts = readable().query<AlertDb, []>("SELECT * FROM alerts").all();
  const triggers = new Map([...new Set(alerts.map(({ project_id }) => project_id))].map((project) => [project, triggersOf(project)]));
  const [rows, kept] = await Promise.all([Promise.all(alerts.map((alert) => standing(alert, now, caught.get(alert.id) ?? [], triggers.get(alert.project_id)))), unwatched({ env: config.alertEnvironment }, now)]);
  return inOrder([...rows, ...kept.map(rowOf)], alerts);
}
function inOrder(rows: AlertRow[], alerts: readonly AlertDb[]): AlertRow[] {
  const stops = new Set(alerts.filter(({ rule }) => stopsWork(JSON.parse(rule) as AlertRule)).map(({ id }) => id));
  const near = ({ stands, against }: AlertRow) => (stands === "firing" || stands === "close" || stands === "untold" ? (against.spent ?? 0) : 0);
  return rows.toSorted((a, b) => ORDER[a.stands] - ORDER[b.stands] || (a.stands === "firing" ? Number(stops.has(b.id)) - Number(stops.has(a.id)) : 0) || near(b) - near(a) || (b.since ?? 0) - (a.since ?? 0) || a.name.localeCompare(b.name));
}
/** Those that fire now, as the list says them. The ones about late work are left out: whoever asks has the queues themselves. */
export async function firingAlerts(now = Date.now()): Promise<AlertRow[]> {
  const alerts = readable().query<AlertDb, []>("SELECT * FROM alerts WHERE state = 'firing' AND paused = 0").all().filter(({ rule }) => (JSON.parse(rule) as AlertRule).when.source !== "oldest-due");
  return inOrder(await Promise.all(alerts.map((alert) => standing(alert, now, []))), alerts);
}
/** An objective or a rule of the code, as the alert it could be. */
function rowOf(one: Objective): AlertRow {
  const against: Against = one.now === null ? { goal: one.sort === "budget" ? one.goal : one.atMost, now: null, unit: one.sort === "budget" ? "%" : "", spent: null, why: "none" }
    : one.sort === "budget" ? { goal: one.goal, now: one.now, unit: "%", spent: (100 - one.left) / 100 } : { goal: one.atMost, now: one.most, unit: "", noun: one.noun, spent: spentBy({ now: one.most, goal: one.atMost, under: false, share: false }) };
  const sort = one.sort === "budget" ? "kept" : "each";
  const place = one.sort === "rule" && one.watches;
  const about = place ? ("kind" in place ? { only: place.kind, mono: true as const } : { only: [place.method, place.route].filter(Boolean).join(" "), mono: true as const }) : { only: one.sort === "rule" ? "Every route" : "SQL" };
  return { id: one.id, name: one.name, kind: place && "kind" in place ? "queue" : "service", ...about, measure: "", after: one.sort === "budget" ? "went well" : `${one.noun === "call" ? "calls" : "queries"} in one ${one.of}`, clocked: false, sort, against, since: null, silent: null, open: null, quietUntil: null, over: one.sort === "rule" ? one.last.length : 0, right: 0, tells: 0, speed: one.sort === "budget" ? one.speed : null, error: null, untold: true, stands: standsOf({ paused: false, firing: false, unchecked: false, watched: false, sort, against, clocked: false }) };
}

const KIND_OF_CHANNEL: Record<string, string> = ownNames({ slack: "Slack", discord: "Discord", email: "E-mail", webhook: "Webhook" });
/** Everything an alert can tell. */
export function told() {
  const own = readable().query<{ name: string; kind: string }, []>("SELECT name, kind FROM channels WHERE kind NOT IN ('t3', 'claude', 'agent') ORDER BY name").all().map(({ name, kind }) => ({ name, kind: KIND_OF_CHANNEL[kind] ?? kind }));
  const applied = appliedChannels(projectHere() ?? DEFAULT_PROJECT).map(({ name, kind }) => ({ name, kind: KIND_OF_CHANNEL[kind]! }));
  return [...own, ...applied, ...registry.channels.map(({ name }) => ({ name, kind: "In code" })), ...(config.slackWebhook && !own.length ? [{ name: "Slack", kind: "Slack" }] : [])];
}

export async function alertPage({ id }: { id: string }, now = Date.now()) {
  syncCodeAlerts();
  const alert = readable().query<AlertDb, [string]>("SELECT * FROM alerts WHERE id = ?").get(id);
  if (!alert) throw new HttpError(404, "This alert does not exist.");
  const rule = JSON.parse(alert.rule) as AlertRule;
  const caught = caughtSince(now - DAYS * DAY, id).get(id) ?? [];
  const words = { ...(await standing(alert, now, caught)), caught, value: alert.value, line: await lineOf(rule), under: isUnder(rule), unit: rule.unit ?? "", paused: alert.paused === 1, unchecked: alert.unchecked_since !== null && alert.paused === 0 && alert.state !== "firing" };
  const open = words.caught.findLast(({ to }) => to === null);
  // One that cannot be checked has no history to draw either. The page says why, and is where it is repaired.
  const orNothing = (error: unknown): Measured => { if (alert.error === null) throw error; return { start: now - DAYS * DAY, step: DAY, values: Array<null>(DAYS).fill(null) }; };
  const [asks, kept] = [inWords(rule), keptIn(rule)];
  const [hourly, days, weeks, recent] = await Promise.all([kept && hourlyOf(kept.ask, kept.over, now).catch(() => null), failedEachDay(rule.when, now).catch(() => null), measured(rule, now, id).catch(orNothing), lately(rule, Math.min(now - 120 * MINUTE, (open?.from ?? now) - 60 * MINUTE), now, id, open ? words.value : null).catch(orNothing)]);
  const incident = open && readable().query<{ owner: string | null; notified: number }, [number]>("SELECT owner, notified FROM incidents WHERE id = ?").get(open.id);
  return {
    ...words, rule, /** The same, as questions. */ asks, weeks, /** A share to keep, by the hour. */ hourly, recent, now, failed: days,
    /** When a job that has a clock ran last, by when it must run again, and its last runs when Vigie holds them. */
    clock: words.clocked && words.against.now !== null ? { last: now - words.against.now, due: words.against.goal === null ? null : now - words.against.now + words.against.goal, runs: runsWatched(alert.id) } : null,
    does: thenOf(alert, rule, open?.from ?? null, now),
    inCode: alert.managed_in === "code", file: registry.alerts.find((one) => one.id === id)?.file ?? "",
    open: open && incident ? { ...open, owner: incident.owner, told: incident.notified === 1 } : null,
    team: teamOf(rule.when),
    channels: told(),
    ...triggersOver(alert),
    /** What it said and a channel refused. It is tried again. */
    unreached: unreached(id).map(({ channel, error }) => ({ channel, error })),
    address: rule.when.source === "address" ? addressFound(id, rule.when) : null,
  };
}
/** The share it keeps, and over how long. Null: it keeps none. */
export function keptIn(rule: AlertRule) {
  const said = rule.when.source === "budget" ? rule : inWords(rule);
  return said?.when.source === "budget" ? { ask: said.when.ask, over: said.window } : null;
}
/** The same alert in the words of today, for the page that changes it: an objective is a share to keep, and what an older version wrote is a question. Null: nothing it is made of is a question. */
export function inWords(rule: AlertRule): AlertRule | null {
  const { when } = rule;
  const { above: _above, below: _below, sigma: _sigma, unit: _unit, for: _for, when: _when, ...rest } = rule;
  if (when.source === "slo-burn") {
    const slo = registry.catalog.slos?.find(({ id }) => id === when.slo);
    const kept = shareKept(when.slo) ?? (slo && keptOf(slo));
    return kept ? { ...rest, when: { source: "budget", ...kept }, above: 100, unit: "% of its budget", window: `${DAYS}d` } : null;
  }
  if (when.source === "rule-violation") {
    const limit = limitInside(when.rule) ?? registry.catalog.rules?.find(({ id }) => id === when.rule);
    const inside = limit && insideOf(limit);
    return inside ? { ...rest, when: { source: "question", ask: inside.ask }, above: inside.above, window: "1h" } : null;
  }
  return inQuestion(rule);
}
const HOUR = 60 * MINUTE;
/** For a share to keep, hour by hour: how many there were and how many of them failed, from one length of it before what is drawn. */
export async function hourlyOf(ask: AskJson, over: string, now: number): Promise<Hourly> {
  const window = seconds(over) * 1000;
  const start = Math.floor((now - DAYS * DAY - window) / HOUR) * HOUR;
  const { by: _by, top: _top, ...whole } = ask;
  const read = (one: AskJson) => valuesBetween({ source: "question", ask: one }, { from: start, to: now, step: HOUR / 1000 }, config.alertEnvironment);
  const [shares, counts] = await Promise.all([read(whole), read({ ...whole, measure: "count" })]);
  const [counted, failed] = [Array<number>(Math.ceil((now - start) / HOUR)).fill(0), [] as number[]];
  for (const { t, v } of counts) counted[Math.floor((t - start) / HOUR)] = v;
  counted.forEach((_, slot) => { failed[slot] = 0; });
  for (const { t, v } of shares) { const slot = Math.floor((t - start) / HOUR); failed[slot] = Math.round((counted[slot] ?? 0) * (1 - v / 100)); }
  return { start, window, shown: DAYS * DAY, counted, failed };
}
/** For a share to keep: how much of each of the last days went wrong. */
async function failedEachDay(when: AlertWhen, now: number): Promise<Measured | null> {
  const start = new Date(now).setHours(0, 0, 0, 0) - (DAYS - 1) * DAY;
  if (when.source === "slo-burn") {
    const days = (await slos({ env: config.alertEnvironment })).find(({ id }) => id === when.slo)?.daily ?? [];
    return { start: now - days.length * DAY, step: DAY, values: days.map((good) => (good === null ? null : 100 - good)) };
  }
  if (when.source !== "budget") return null;
  const values = Array<number | null>(DAYS).fill(null);
  for (const { t, v } of await valuesBetween({ source: "question", ask: when.ask, below: true }, { from: start, to: now, step: DAY / 1000 }, config.alertEnvironment)) {
    const day = Math.floor((t - start) / DAY);
    if (day >= 0 && day < DAYS) values[day] = Math.max(0, 100 - v);
  }
  return { start, step: DAY, values };
}

/** Whom it tells and the agents it starts, each with what came of it the last time. */
export type Then = { name: string; is: "channel" | "person" | "agent"; /** The trigger of an agent. */ trigger?: string; /** In two words: "Told", "Fix ready", "Not sent". Left out: it never had to. */ word?: string; at?: number; bad?: true; good?: true; /** Why it could not. */ why?: string };
function thenOf(alert: AlertDb, rule: AlertRule, since: number | null, now: number): Then[] {
  const names = toldBy(alert, rule);
  const kinds = new Map(told().map(({ name, kind }) => [name, kind]));
  const refused = new Map(unreached(alert.id).map(({ channel, error }) => [channel, error]));
  const quiet = since !== null && ((alert.quiet_until ?? 0) > now || inQuietHours(rule.quiet, now));
  const last = readable().query<{ at: number }, [string, string]>("SELECT at FROM channel_message WHERE channel = ? AND error IS NULL AND alerts IS NOT NULL AND EXISTS (SELECT 1 FROM json_each(alerts) WHERE value = ?) ORDER BY at DESC LIMIT 1");
  const channels = names === null ? [] : channelsFor(alert.project_id, names).map(({ name }): Then => {
    const is = kinds.get(name) === "E-mail" ? "person" : "channel";
    const why = refused.get(name);
    if (why) return { name, is, word: "Not sent", bad: true, why };
    const at = last.get(name, alert.id)?.at;
    if (at !== undefined && at >= (since ?? 0)) return { name, is, word: "Told", at };
    return { name, is, ...(since !== null && { word: quiet ? "Quiet" : "Waits" }) };
  });
  const session = readable().query<Session, [string]>("SELECT * FROM agent_session WHERE about_kind = 'alert' AND about = ? ORDER BY created_at DESC LIMIT 20").all(alert.id);
  const agents = triggersOver(alert).starts.map(({ id: trigger, agent, on }): Then => {
    const its = session.find((one) => one.agent === agent && one.created_at >= (since ?? 0));
    if (!its) return { name: agent, is: "agent", trigger, ...(!on && { word: "Off" }) };
    const { word, bad } = standsAt(its, now);
    return { name: agent, is: "agent", trigger, word, at: its.created_at, ...(bad && { bad }), ...(its.state === "fix" && { good: true as const }) };
  });
  return [...channels, ...agents];
}

const watching = (id: string, all: ReturnType<typeof triggersOf>) => all.filter(({ when, only, from }) => when.startsWith("alert.") && (only.alert ?? id) === id && (from === "app" || from === "usual"));
const startsOf = (id: string, all: ReturnType<typeof triggersOf>) => watching(id, all).filter(({ limits }) => limits);
/** The triggers that are about it beside its own: the agents they start, and whether an alert that names nobody tells everyone. */
function triggersOver({ id, project_id }: Pick<AlertDb, "id" | "project_id">) {
  const all = watching(id, triggersOf(project_id));
  return {
    starts: startsOf(id, all).map(({ id: trigger, name, tells, on, only }) => ({ id: trigger, name, agent: tells?.[0] ?? "", on, /** For any alert: it is not of this one alone. */ every: only.alert === undefined })),
    /** Of a trigger, and not of the alert. */
    told: [...new Set(all.filter(({ limits, on, tells }) => !limits && on && tells).flatMap(({ tells }) => tells!))],
    tellsAll: all.some(({ on, tells, limits, when }) => on && !limits && tells === null && when === "alert.fired"),
  };
}
/** What the last check of an address found. One written in code is changed there. */
function addressFound(alert: string, when: Address) {
  const monitor = monitorOf(alert, when);
  return monitor && { found: foundOf(monitor), inCode: monitor.managed_in === "code", asked: monitor.managed_in === "app" || config.mode !== "local" };
}
export type AlertPage = Awaited<ReturnType<typeof alertPage>>;

const NOTHING = (now: number): Measured => ({ start: now - DAYS * DAY, step: DAY, values: [] });
/** Thirty days of a rule that is not saved yet, and where its line would be. */
export async function alertTrial({ rule: typed }: { rule: AlertRule }, actor: Actor, now = Date.now()) {
  const rule = inFull(typed);
  checkTypedRule(rule, actor, config.alertEnvironment, watchedIn(projectHere() ?? DEFAULT_PROJECT, rule.when));
  const asks = inWords(rule);
  const kept = asks?.when.source === "budget" ? asks.when : rule.when.source === "budget" ? rule.when : null;
  // A share to keep is counted by the hour: nothing of it is measured by windows.
  const [weeks, hourly] = await Promise.all([kept ? NOTHING(now) : measured(asks ?? rule, now), kept && hourlyOf(kept.ask, asks?.window ?? rule.window, now)]);
  const seen = weeks.values.filter((value) => value !== null);
  const line = rule.sigma ? (sigmaLine(seen, rule.sigma)?.line ?? null) : (rule.below ?? rule.above ?? null);
  return { weeks, line, hourly, asks, ...subjectOf(rule.when) };
}

/** What an alert can watch here: what was seen in the last week. */
export async function alertTargets(now = Date.now()) {
  const how = { params: { env: config.alertEnvironment, from: dt(now - 7 * DAY) }, timeout: 10 };
  const [routes, queues, metrics] = await Promise.all([
    query<{ method: string; route: string }>("SELECT Method AS method, Route AS route FROM req_1m WHERE Environment = {env:String} AND Minute >= toDateTime64({from:String}, 3) AND Route != '' GROUP BY method, route ORDER BY sum(Requests) DESC LIMIT 1000", how),
    query<{ kind: string }>("SELECT TaskKind AS kind FROM task_1m WHERE Environment = {env:String} AND Minute >= toDateTime64({from:String}, 3) AND TaskKind != '' GROUP BY kind ORDER BY kind LIMIT 1000", how),
    query<Pick<Received, "name" | "unit" | "is">>(`SELECT * FROM (${([["metrics_gauge", "level"], ["metrics_sum", "counter"], ["metrics_histogram", "histogram"]] as const).map(([table, is]) => `SELECT MetricName AS name, any(MetricUnit) AS unit, '${is}' AS is FROM ${table} WHERE Environment = {env:String} AND TimeUnix >= toDateTime64({from:String}, 3) GROUP BY name`).join(" UNION ALL ")}) ORDER BY name LIMIT 1000`, how),
  ]);
  return {
    routes: routes.map(({ method, route }) => `${method} ${route}`), queues: queues.map(({ kind }) => kind),
    // A level is watched by its highest, its average or its last. What adds up, or holds many values, is asked as Explore draws it.
    metrics: metrics.map(({ name, unit, is }) => ({ name, unit, ask: is === "level" ? null : askOfMetric({ name, is }) })),
    objectives: registry.catalog.slos!.map(({ id, name }) => ({ id, name })), rules: registry.catalog.rules!.map(({ id, name }) => ({ id, name })), channels: told(),
  };
}
export type AlertTargets = Awaited<ReturnType<typeof alertTargets>>;

const note = (incident: number, at: number, actor: Doer, action: string, text?: string) => db.query("INSERT INTO incident_activity (incident_id, at, actor, action, note) VALUES (?, ?, ?, ?, ?)").run(incident, at, actor.name, action, text || null);

/** No message for a while. It still records, and when the silence ends it tells people if it still fires. */
export function quietAlert({ id, minutes }: { id: string; minutes: number }, actor: Actor, now = Date.now()) {
  const alert = toChange<AlertDb>(actor, "alerts:write", "alerts", id);
  db.query("UPDATE alerts SET quiet_until = ? WHERE id = ?").run(minutes ? now + minutes * MINUTE : null, id);
  audit(actor, minutes ? `Quiet for ${minutes} min` : "Told to speak again", { target: { type: "alert", id, name: alert.name }, permission: "alerts:write", at: { project: alert.project_id } });
  return { ok: true };
}

/** What someone says about the last time it fired: it was right, or it was expected and nobody had to come. */
export function judgeAlert({ id, verdict, note: why = "" }: { id: string; verdict: "right" | "expected" | "undo"; note?: string }, actor: Actor, now = Date.now()) {
  const alert = toChange<AlertDb>(actor, "alerts:write", "alerts", id);
  const environment = config.alertEnvironment;
  if (verdict === "undo") {
    const last = lastVerdict(environment, "alert", id);
    if (last) undoVerdict(last.id, actor, now);
  } else saveVerdict({ project: alert.project_id, environment, kind: "alert", target: id, verdict: verdict === "right" ? "fixed" : "expected", note: why.trim(), until: null, usual: 0, before: null }, actor, now);
  audit(actor, verdict === "undo" ? "Took back a verdict" : `Judged ${verdict}`, { target: { type: "alert", id, name: alert.name }, permission: "alerts:write", at: { project: alert.project_id, environment }, ...(why.trim() && { reason: why.trim() }) });
  return { ok: true };
}

const incidentOf = (id: number, actor: Actor) => {
  const incident = readable().query<IncidentDb, [number]>("SELECT * FROM incidents WHERE id = ?").get(id);
  if (!incident) throw new HttpError(404, "This incident does not exist.");
  return { incident, alert: toChange<AlertDb>(actor, "alerts:write", "alerts", incident.alert_id) };
};

/** Takes an incident, gives it, or writes what was done. */
export function workIncident({ id, owner, note: text }: { id: number; owner?: string | null; note?: string }, actor: Actor, now = Date.now()) {
  const { incident, alert } = incidentOf(id, actor);
  if (owner !== undefined && owner !== incident.owner) {
    db.query("UPDATE incidents SET owner = ? WHERE id = ?").run(owner || null, id);
    note(id, now, actor, !owner ? "Left it" : owner === actor.name ? TOOK : `Gave it to ${owner}`);
  }
  if (text?.trim()) note(id, now, actor, "Wrote", text.trim().slice(0, 2000));
  audit(actor, owner !== undefined ? "Assigned an incident" : "Wrote on an incident", { target: { type: "alert", id: alert.id, name: alert.name }, permission: "alerts:write", at: { project: alert.project_id, environment: config.alertEnvironment } });
  return { ok: true };
}

/** For the seed and the tests: the firings that a rule finds in the thirty days behind it. */
export const firingsOf = async (rule: AlertRule, now = Date.now(), id = "") => wouldFire(await measured(rule, now, id), { at: rule.below ?? rule.above ?? Infinity, under: isUnder(rule), hold: seconds(rule.for) * 1000 });
