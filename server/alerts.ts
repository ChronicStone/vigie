import { burnOf, lastHeard, limitInside, noLonger, shareKept } from "./definitions/carried.ts";
import { appliedAlerts, appliedProbes, groupsGoSilent, groupsPast, inUse, isUnder, isWatched, lastOf, measuredNow, neededFor, type Past, saysZero, type Seen, valueNow, valuesOver } from "./definitions/watching.ts";
import { nowReading } from "./access/reading.ts";
import { isOfMetrics, whyNotHeard, whyNothing } from "./heard.ts";
import { said } from "./state/hearing.ts";
import { DEFAULT_PROJECT } from "./access/store.ts";
import { query } from "./lib/clickhouse.ts";
import { inUnit } from "./lib/in-unit.ts";
import { config } from "./config.ts";
import { explainError, registry } from "./extensions/index.ts";
import { HttpError } from "./lib/http-error.ts";
import { aboutTheText, ClickHouseError } from "./lib/store-problem.ts";
import { humanDuration, humanWindow, type Notice } from "./notify.ts";
import { channelsFor, forgetFiring, isWaiting, notifyChannels, sendWaiting } from "./sending.ts";
import { db } from "./state/db.ts";
import { addressNews, failedSince, forgetAddress, minutesFailing, minutesFailingBetween, pairAddresses, takeOver, writeAddresses } from "./state/addresses.ts";
import { UNSAID } from "./query/meter.ts";
import { DOWN_METRIC, heartbeatNews } from "./state/heartbeats.ts";
import { lastValue, noteHappening } from "./state/happenings.ts";
import { newKinds } from "./state/issues.ts";
import { forProject } from "./state/projects.ts";
import { toldBy } from "./triggers/model.ts";
import { dt, type Scope } from "./api/http.ts";
import { filterSql, LEVEL, levelsOf, parseSearch, saysSql } from "./api/logs.ts";
import type { AlertRule, AlertWhen, QuietHours } from "../sdk/v1.ts";

export { notifyChannels, webhookHeaders } from "./sending.ts";

const seconds = (text: string) => {
  const m = text?.match(/^(\d+)(s|m|h|d)$/);
  return m ? Number(m[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[m[2] as "s"] : 600;
};

const failureRate = (count: string, failed: string) => `if(sumIf(${count}, ${failed}) >= {minFailures:UInt32}, sumIf(${count}, ${failed}) / greatest(sum(${count}), 1) * 100, 0)`;

const ofRoute = ({ method, route }: { method?: string; route?: string }) => `${method ? " AND Method = {method:String}" : ""}${route ? " AND Route = {route:String}" : ""}`;

/**
 * Every rule compiles to one query. The chart reads a value per time bucket. The evaluator reads one value for the
 * whole window: buckets sit on the clock, so the last one may hold a single minute, where one failure is a high rate.
 */
export function compile(when: AlertWhen, as: "buckets" | "window") {
  const t = as === "window" ? "toUnixTimestamp(max(TS)) * 1000" : "toUnixTimestamp(toStartOfInterval(TS, toIntervalSecond({step:UInt32}))) * 1000";
  const grouped = as === "window" ? "" : " GROUP BY t ORDER BY t";
  const time = (column: string) => `${column} >= toDateTime64({from:String}, 3) AND ${column} <= toDateTime64({to:String}, 3) AND Environment = {env:String}`;
  const params: Record<string, any> = {};
  switch (when.source) {
    case "task-failure-rate":
      if (when.kind) params.kind = when.kind;
      params.minFailures = when.minFailures ?? 1;
      return { params, sql: `SELECT ${t.replace("TS", "Minute")} AS t, ${failureRate("Attempts", "Outcome = 'failed'")} AS v FROM task_1m WHERE ${time("Minute")} ${when.kind ? "AND TaskKind = {kind:String}" : ""}${grouped}` };
    case "oldest-due":
      if (when.kind) params.kind = when.kind;
      return { params, sql: `SELECT ${t.replace("TS", "TimeUnix")} AS t, max(Value) AS v FROM metrics_gauge WHERE MetricName = '${config.taskMetrics}.oldest_due_age' AND ${time("TimeUnix")}${when.kind ? " AND Attributes['task.kind'] = {kind:String}" : ""}${grouped}` };
    case "request-error-rate":
      Object.assign(params, { minFailures: when.minFailures ?? 1, method: when.method, route: when.route });
      return { params, sql: `SELECT ${t.replace("TS", "Minute")} AS t, ${failureRate("Requests", "StatusClass >= 500")} AS v FROM req_1m WHERE ${time("Minute")}${ofRoute(when)}${grouped}` };
    case "route-p95":
      Object.assign(params, { method: when.method, route: when.route, min: when.minRequests ?? 0 });
      return { params, sql: `SELECT ${t.replace("TS", "Minute")} AS t, if(sum(Requests) >= {min:UInt32}, ifNotFinite(quantilesTDigestMerge(0.5, 0.95, 0.99)(Quantiles)[2], 0), 0) AS v FROM req_1m WHERE ${time("Minute")}${ofRoute(when)}${grouped}` };
    case "log-count": {
      const parts = Object.entries(when.where).map(([key, value], index) => {
        params[`k${index}`] = key;
        params[`v${index}`] = value;
        return `LogAttributes[{k${index}:String}] = {v${index}:String}`;
      });
      const { filters, text } = parseSearch(when.search ?? "");
      parts.push(...filterSql(filters, params));
      if (text) parts.push(saysSql(text, params));
      const levels = levelsOf(when.level);
      if (levels.length) {
        params.level = levels;
        parts.push(`${LEVEL} IN {level:Array(String)}`);
      }
      return { params, sql: `SELECT ${t.replace("TS", "Timestamp")} AS t, count() AS v FROM logs WHERE ${time("Timestamp")} AND ${parts.join(" AND ") || "1"}${grouped}` };
    }
    case "absence":
      params.kind = when.taskKind;
      return { params, sql: `SELECT ${t.replace("TS", "Minute")} AS t, sum(Attempts) AS v FROM task_1m WHERE ${time("Minute")} AND TaskKind = {kind:String}${grouped}` };
    case "metric": {
      params.name = when.name;
      const parts = Object.entries(when.attributes ?? {}).map(([key, value], index) => {
        params[`k${index}`] = key;
        params[`v${index}`] = value;
        return ` AND Attributes[{k${index}:String}] = {v${index}:String}`;
      });
      const agg = when.agg === "max" ? "max(Value)" : when.agg === "latest" ? "argMax(Value, TimeUnix)" : "ifNotFinite(avg(Value), 0)";
      return { params, sql: `SELECT ${t.replace("TS", "TimeUnix")} AS t, ${agg} AS v FROM metrics_gauge WHERE MetricName = {name:String} AND ${time("TimeUnix")}${parts.join("")}${grouped}` };
    }
    case "sql":
      return { params, sql: when.sql };
    default:
      throw new Error(`${when.source} has no history query.`);
  }
}

/** These read what the SLO and rule pages already compute. They are live values, so they have no history to draw. */
async function liveValue(rule: AlertRule, env: string, id: string): Promise<Read | null> {
  const { when } = rule;
  const gone = (name: string) => {
    const last = db.query<{ value: number | null }, [string]>("SELECT value FROM alerts WHERE id = ?").get(id)?.value ?? null;
    return new Error(`Nothing is called "${name}" any more.${last === null ? "" : ` Last: ${fmt(rule, last)}`}`);
  };
  const { rules, slos } = await import("./api/reliability.ts");
  // One whose definition was moved to the app goes on with what took its place. One that has none is not at zero: it is not known.
  if (when.source === "slo-burn") {
    const one = (await slos({ env: env as "PRD" })).find((slo) => slo.id === when.slo);
    const kept = one ? undefined : shareKept(when.slo);
    if (!one && !kept) throw gone(when.slo);
    if (one) return { value: one.burn, seen: { goal: one.objective, speed: one.burn, ...(one.total && { kept: one.attained }) } };
    const [speed, whole] = await Promise.all([burnOf(kept!, env), measuredNow({ source: "budget", ...kept! }, 30 * 86_400_000, env)]);
    return { value: speed, seen: { ...whole.seen, goal: kept!.keep, speed } };
  }
  if (when.source === "rule-violation") {
    const now = Date.now();
    const hour = { env: env as "PRD", from: now - 3_600_000, to: now };
    const one = (await rules(hour)).find((rule) => rule.id === when.rule);
    const limit = one ? undefined : limitInside(when.rule);
    if (!one && !limit) throw gone(when.rule);
    const read = one ?? (await rules(hour, [limit!]))[0]!;
    return { value: read.violated, seen: { most: read.most, atMost: read.atMost, noun: read.noun } };
  }
  return null;
}

/** A name of V1 that the app does not say any more: its alert is not checked, which is told once, with its last figure. */
async function sayGone(rule: AlertRule, env: string) {
  const { when } = rule;
  if (!isWatched(when)) return;
  const window = seconds(rule.window) * 1000;
  const at = await lastHeard(when.source === "late" ? when.runs : when.ask, env, Date.now(), Math.max(3_600_000, window));
  if (at === null) return;
  const last = await valueNow(when, window, env, at + 1000).catch(() => null);
  throw new Error(noLonger(at, last === null ? undefined : fmt(rule, last)));
}

/** Null: nothing was measured, which neither fires nor recovers. */
type Read = { value: number | null; seen?: Seen };
export const evaluateRule = async (rule: AlertRule, env: string, id = "") => (await readRule(rule, env, id)).value;
/** `heard`: Vigie could hear all along, so nothing at all is 0. */
async function readRule(rule: AlertRule, env: string, id: string, heard = false): Promise<Read> {
  if (rule.when.source === "address") return { value: minutesFailing(id, rule.when) };
  if (isWatched(rule.when)) {
    const { value, seen } = await measuredNow(rule.when, seconds(rule.window) * 1000, env, Date.now(), heard ? { ...inUse(), heard } : undefined);
    // Under its line, nothing is what it waits for. Over it, nothing would look like good news.
    if (value === null || (value === 0 && !isUnder(rule))) await sayGone(rule, env);
    return { value, seen };
  }
  const window = seconds(rule.window);
  const now = Date.now();
  if (rule.when.source === "new-error") return { value: newKinds({ env, from: now - window * 1000, to: now }).length };
  const live = await liveValue(rule, env, id);
  if (live !== null) return live;
  const { sql, params } = compile(rule.when, "window");
  const rows = await query<any>(sql, { params: { ...params, from: dt(now - window * 1000), to: dt(now), env, step: window }, timeout: 8, readonly: true });
  const last = rows.at(-1);
  // A question over no row still answers with one, whose time is 0.
  const isEmpty = !last || Number(last.t) === 0;
  if (isEmpty && !saysZero(rule.when) && !(await isMeasured(rule.when, { from: now - window * 1000, to: now }, env))) return { value: null };
  return { value: last ? Number(last.v) : 0 };
}
const gaugeOf = (when: AlertWhen) => (when.source === "metric" ? when.name : when.source === "oldest-due" ? `${config.taskMetrics}.oldest_due_age` : undefined);
/** Whoever measures it spoke, of something else: an empty queue is not in what a worker says, and a dead worker says nothing. */
async function isMeasured(when: AlertWhen, { from, to }: { from: number; to: number }, env: string) {
  const name = gaugeOf(when);
  return name !== undefined && (await lastGauge(name, env, { from, to })) !== null;
}
async function lastGauge(name: string, env: string, { from, to }: { from: number; to: number }): Promise<number | null> {
  const [row] = await query<{ at: number }>("SELECT toUnixTimestamp64Milli(toDateTime64(max(TimeUnix), 3)) AS at FROM metrics_gauge WHERE MetricName = {name:String} AND Environment = {env:String} AND TimeUnix >= toDateTime64({from:String}, 3) AND TimeUnix <= toDateTime64({to:String}, 3) HAVING count() > 0", { params: { name, env, from: dt(from), to: dt(to) }, timeout: 8 });
  return row ? Number(row.at) : null;
}
/** When what it watches was measured last. */
async function measuredLast(rule: AlertRule, env: string, now: number): Promise<number | null> {
  const name = gaugeOf(rule.when);
  return name ? lastGauge(name, env, { from: now - 30 * 86_400_000, to: now }) : rule.when.source === "question" ? lastOf(rule.when.ask, env, now) : null;
}
const unmeasuredSaid = (at: number) => `Nothing has measured this since ${said(at)}, so nobody knows whether it is over.`;
/** Nothing measures it any more, so it goes on as it was: since when. Null when that is not what is wrong. */
export async function silentSince({ state, error }: { state: string; error: string | null }, rule: AlertRule, now: number): Promise<number | null> {
  if (state !== "firing" || error === null) return null;
  const at = await measuredLast(rule, config.alertEnvironment, now).catch(() => null);
  return at !== null && error === unmeasuredSaid(at) ? at : null;
}

/** Quiet hours may wrap past midnight, so 22:00 to 07:00 covers both ends of the night. */
export function inQuietHours(quiet: QuietHours | undefined, now = Date.now()) {
  if (!quiet) return false;
  const minutes = (text: string) => {
    const [h, m] = text.split(":").map(Number);
    return (h ?? 0) * 60 + (m ?? 0);
  };
  const parts = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: quiet.timezone }).formatToParts(now);
  const current = Number(parts.find((p) => p.type === "hour")!.value) * 60 + Number(parts.find((p) => p.type === "minute")!.value);
  const from = minutes(quiet.from);
  const to = minutes(quiet.to);
  return from <= to ? current >= from && current < to : current >= from || current < to;
}

/** Twice as bad as the last time that was said: "4%" then "8%", or half of what is left for an alert that fires under its line. */
export const isWorse = (rule: Pick<AlertRule, "below" | "sigma">, now: number, said: number) => said > 0 && (rule.below !== undefined && !rule.sigma ? now <= said / 2 : now >= said * 2);

/** A line far enough above normal that ordinary noise does not cross it. A perfectly flat history must not fire on the first small bump. */
export function sigmaLine(values: number[], sigma: number) {
  if (values.length < 24) return null;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const deviation = Math.sqrt(values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length);
  return { mean, deviation, line: mean + sigma * Math.max(deviation, Math.abs(mean) * 0.05, 0.01) };
}

const baselines = new Map<string, { at: number; value: ReturnType<typeof sigmaLine> }>();

/** The last 7 days of the same value, read at most every 10 minutes per alert. */
export async function anomalyBaseline(rule: AlertRule, env: string, now = Date.now()) {
  const what = nowReading();
  const key = `${typeof what === "string" ? what : what.project.id}:${env}:${JSON.stringify(rule.when)}:${rule.window}:${rule.sigma}`;
  const cached = baselines.get(key);
  if (cached && now - cached.at < 600_000) return cached.value;
  const step = seconds(rule.window);
  const rows = await valuesBetween(rule.when, { from: now - 7 * 86_400_000, to: now - step * 1000, step }, env);
  const value = sigmaLine(rows.map((r) => Number(r.v)), rule.sigma ?? 3);
  baselines.set(key, { at: now, value });
  return value;
}

export async function alertHistory(rule: AlertRule, scope: Scope, id = "") {
  if (rule.when.source === "slo-burn" || rule.when.source === "rule-violation") return [];
  const span = scope.to - scope.from;
  const step = Math.max(60, Math.floor(span / 1000 / 120));
  return valuesBetween(rule.when, { from: scope.from, to: scope.to, step }, scope.env, id);
}

/** The value of a rule at each `step` seconds of a period. */
export async function valuesBetween(when: AlertWhen, { from, to, step }: { from: number; to: number; step: number }, env: string, id = ""): Promise<{ t: number; v: number }[]> {
  if (when.source === "address") return minutesFailingBetween(id, when, { from, to, step });
  if (isWatched(when)) return valuesOver(when, { from, to, step: step * 1000 }, env);
  if (when.source === "new-error") return [...Map.groupBy(newKinds({ env, from, to }), ({ first_seen }) => Math.floor(first_seen / (step * 1000)) * step * 1000)].map(([t, kinds]) => ({ t, v: kinds.length })).toSorted((a, b) => a.t - b.t);
  const { sql, params } = compile(when, "buckets");
  return query<{ t: number; v: number }>(sql, { params: { ...params, from: dt(from), to: dt(to), env, step }, timeout: 15, readonly: true });
}

const ENV_NAME: Record<string, string> = { PRD: "Production", STG: "Test", DEV: "Local" };

/** The message says what the number means, not which query crossed which line. */
export function summaryOf(rule: AlertRule, value: number) {
  // "in the last 5 min", and "in the last hour" for one.
  const window = humanWindow(rule.window).replace(/^1 (?=\w)/, "").replace(/^h$/, "hour").replace(/^min$/, "minute");
  const limit = rule.sigma ? `far ${rule.sigma > 0 ? "above" : "below"} its usual level` : rule.below !== undefined ? `It should stay above ${fmt(rule, rule.below)}` : `Limit is ${fmt(rule, rule.above ?? 0)}`;
  const close = rule.sigma ? `That is ${limit}.` : `${limit}.`;
  switch (rule.when.source) {
    case "task-failure-rate":
      return `${fmt(rule, value)} of the tries of a job failed in the last ${window}. ${close}`;
    case "request-error-rate":
      return `${fmt(rule, value)} of requests answered with a server error in the last ${window}. ${close}`;
    case "route-p95":
      return `The slowest 5% of requests took ${fmt(rule, value)} or more in the last ${window}. ${close}`;
    case "oldest-due":
      return `The oldest job due to run has waited ${humanDuration(value * 1000)}. ${close}`;
    case "absence":
      return `${rule.when.taskKind} has not run in the last ${window}.`;
    case "late":
      return `It should have started ${humanDuration(value * 60_000)} ago.`;
    case "budget":
      return rule.condition ? `${rule.condition}: ${fmt(rule, value)} is used.` : `${fmt(rule, value)} is used.`;
    case "new-error":
      return `${Math.round(value)} new ${Math.round(value) === 1 ? "kind" : "kinds"} of error appeared in the last ${window}.`;
    default:
      if (value === 0 && rule.below !== undefined && saysZero(rule.when)) return `Nothing came in the last ${window}.${rule.below > 1 ? ` ${close}` : ""}`;
      return `Now ${fmt(rule, value)} over the last ${window}. ${close}`;
  }
}

type Cause = { count: string; code: string; where: string; traceId: string; taskId: string; fingerprint: string; attrs: Record<string, string> };

/** What is behind an alert: the errors or routes that make up the number. Nothing here may fail the alert itself. */
export async function causesOf(rule: AlertRule, env: string): Promise<Cause[]> {
  const now = Date.now();
  const from = now - seconds(rule.window) * 1000;
  const params = { from: dt(from), env, ...(rule.when.source === "new-error" && { kinds: newKinds({ env, from, to: now }).map(({ fingerprint }) => fingerprint) }) };
  const scope = "Timestamp >= toDateTime64({from:String}, 3) AND Environment = {env:String}";
  const where = "if(TaskKind != '', TaskKind, concat(Method, ' ', Route))";
  try {
    if (rule.when.source === "route-p95") {
      const rows = await query<any>(`SELECT ${where} AS at, round(quantileTDigest(0.95)(DurationMs)) AS ms, any(TraceId) AS traceId FROM logs WHERE ${scope} AND Kind = 'request' GROUP BY at ORDER BY ms DESC LIMIT 3`, { params, timeout: 5 });
      return rows.map((row) => ({ count: `${row.ms} ms`, code: "p95", where: row.at, traceId: row.traceId, taskId: "", fingerprint: "", attrs: {} }));
    }
    if (!["task-failure-rate", "request-error-rate", "new-error", "log-count"].includes(rule.when.source)) return [];
    const kind = rule.when.source === "task-failure-rate" ? "AND Kind = 'task'" : rule.when.source === "request-error-rate" ? "AND Kind = 'request' AND Status >= 500" : rule.when.source === "new-error" ? "AND Fingerprint IN {kinds:Array(String)}" : "";
    const code = "if(LogAttributes['taskOutcome.code'] != '', LogAttributes['taskOutcome.code'], if(LogAttributes['error.name'] != '', LogAttributes['error.name'], if(Status >= 500, toString(Status), 'Error')))";
    const rows = await query<any>(`SELECT ${code} AS code, ${where} AS at, count() AS n, any(TraceId) AS traceId, any(TaskId) AS taskId, any(Fingerprint) AS fingerprint, any(LogAttributes) AS attrs FROM logs WHERE ${scope} ${kind} AND (Outcome = 'failed' OR SeverityText IN ('error', 'fatal')) GROUP BY code, at ORDER BY n DESC LIMIT 3`, { params, timeout: 5 });
    return rows.map((row) => ({ count: `${row.n}×`, code: row.code, where: row.at, traceId: row.traceId, taskId: row.taskId, fingerprint: row.fingerprint, attrs: row.attrs ?? {} }));
  } catch {
    return [];
  }
}

function headlineOf(attrs: Record<string, string>, fallback: string) {
  const code = attrs["taskOutcome.code"] ?? attrs.reason ?? attrs["error.code"] ?? "";
  const error = { name: attrs["error.name"] ?? attrs["error.type"] ?? "", message: attrs["error.message"] ?? "", code, attr: (key: string) => attrs[key] ?? "" };
  for (const renderer of registry.errorRenderers) {
    try {
      if (renderer.match(error) && renderer.headline) return { title: renderer.headline(error), recovered: renderer.recovered?.(error) ?? "" };
    } catch {}
  }
  return { title: fallback, recovered: "" };
}

type Held = { alert: any; rule: AlertRule; value: number; since: number; note?: string; at: number };
/** The groups past the line of an alert, now or at a moment. A failure hides the list and never the alert. */
export async function pastOf(rule: AlertRule, env: string, { at = Date.now(), told }: { at?: number; told?: true } = {}): Promise<Past | null> {
  if (rule.when.source !== "question" || !rule.when.ask.by?.length) return null;
  try {
    const line = rule.sigma ? (await anomalyBaseline(rule, env, at))?.line : (rule.below ?? rule.above);
    return line === undefined ? null : await groupsPast(rule.when, { line, windowMs: seconds(rule.window) * 1000, env, at, told });
  } catch {
    return null;
  }
}
const NAMED = 3;
const WHOSE: Record<string, [one: string, many: string]> = { user: ["person", "people"], account: ["customer", "customers"] };
/** "/v1/search (4200 ms), /v1/cart (2100 ms) and 49 more". Those who may not be named are counted: "52 people". */
export function saysPast(rule: AlertRule, { of, total, more, rows }: Past): string {
  const count = `${total}${more ? " or more" : ""}`;
  if (rows.some(({ name }) => !name)) return `${count} ${((of.length === 1 && WHOSE[of[0]!]) || ["group", "groups"])[total === 1 && !more ? 0 : 1]}`;
  const first = rows.slice(0, NAMED).map(({ name, value }) => `${name.length > 80 ? `${name.slice(0, 79)}…` : name} (${fmt(rule, value)})`);
  return `${first.join(", ")}${total > NAMED ? ` and ${total - NAMED}${more ? " or" : ""} more` : ""}`;
}

const heldFiring = new Map<string, Held>();
const heldRecovered = new Map<string, Held & { started: number; title: string; recoveredTitle: string }>();

async function firingNotice(group: Held[], env: string): Promise<{ notice: Notice; titles: Map<string, { title: string; recovered: string }> }> {
  const withCauses = await Promise.all(group.map(async (held) => ({ held, causes: await causesOf(held.rule, env) })));
  const lead = withCauses.find((entry) => entry.causes.length) ?? withCauses[0]!;
  const others = withCauses.filter((entry) => entry !== lead).map((entry) => entry.held.alert.name);
  const top = lead.causes[0];
  const job = heartbeatNews(lead.held.alert.project_id, env, lead.held.rule.when) ?? addressNews(lead.held.alert, lead.held.rule.when);
  const { title, recovered } = job ?? headlineOf(top?.attrs ?? {}, `${lead.held.alert.name} is firing`);
  const explained = top ? explainError(top.attrs) : null;
  const url = `${config.publicUrl}/alerts/${encodeURIComponent(lead.held.alert.id)}`;
  const history = await alertHistory(lead.held.rule, { from: Date.now() - 2 * 3_600_000, to: Date.now(), env, bucket: 600 } as Scope, lead.held.alert.id).catch(() => []);
  const past = await pastOf(lead.held.rule, env, { told: true });
  const { rule: { when }, value } = lead.held;
  // It went silent: when it last spoke says more than when Vigie was sure.
  const silent = value !== 0 || !isUnder(lead.held.rule) ? undefined : when.source === "question" ? when.ask : when.source === "absence" ? { from: `job:${when.taskKind}` } : undefined;
  const last = silent ? await lastOf(silent, env).catch(() => null) : null;
  const titles = new Map(group.map((held) => [held.alert.id as string, held === lead.held ? { title, recovered } : { title: `${held.alert.name} is firing`, recovered: "" }]));
  return {
    titles,
    notice: {
      tone: "firing",
      title,
      summary: job?.says ?? [lead.held.alert.name !== title && !title.includes(lead.held.alert.name) ? `${lead.held.alert.name}: ` : "", summaryOf(lead.held.rule, lead.held.value), lead.held.note ?? ""].join("").trim(),
      fields: [
        ...(job?.times ?? [last === null ? { label: "Since", at: lead.held.since } : { label: "Silent since", at: last }]),
        { label: "Environment", value: ENV_NAME[env] ?? env },
        ...(past?.total ? [{ label: "Past the limit", value: saysPast(lead.held.rule, past) }] : []),
        ...(others.length ? [{ label: "Also firing", value: others.join(", ") }] : []),
      ],
      causes: lead.causes.map(({ count, code, where }) => ({ count, code, where })),
      advice: explained?.fix || undefined,
      trend: history.length ? { values: history.map((p: any) => Number(p.v)), label: "last 2 hours" } : undefined,
      links: [
        { label: "Open alert", url },
        ...(top?.taskId ? [{ label: "Latest failure", url: `${config.publicUrl}/tasks/run/${encodeURIComponent(top.taskId)}` }] : top?.traceId ? [{ label: "Latest failure", url: `${config.publicUrl}/traces/${encodeURIComponent(top.traceId)}` }] : []),
        ...(top?.fingerprint ? [{ label: "Issue", url: `${config.publicUrl}/issues/${encodeURIComponent(top.fingerprint)}` }] : []),
      ],
    },
  };
}

function recoveredNotice(group: (Held & { started: number; title: string; recoveredTitle: string })[]): Notice {
  const lead = group[0]!;
  const others = group.slice(1).map((held) => held.alert.name);
  const title = lead.recoveredTitle || `${lead.alert.name} recovered`;
  const limit = lead.rule.sigma ? "" : lead.rule.below !== undefined ? `, should stay above ${fmt(lead.rule, lead.rule.below)}` : `, limit ${fmt(lead.rule, lead.rule.above ?? 0)}`;
  // A job is well again or not. Its 0 says nothing to anyone.
  const now = lead.rule.when.source === "address" || (lead.rule.when.source === "metric" && lead.rule.when.name === DOWN_METRIC) ? "" : ` Now ${fmt(lead.rule, lead.value)}${limit}.`;
  return { tone: "resolved", title, summary: `after ${humanDuration(Date.now() - lead.started)}.${now}${others.length ? ` Also back to normal: ${others.join(", ")}.` : ""}` };
}

/** Alerts that cross their line together are one incident, so they go out as one post. Held briefly so the rest can join. */
async function flushNotices(env: string, now: number) {
  const ready = <T extends Held>(held: Map<string, T>) => {
    const entries = [...held.values()];
    if (!entries.length || now - Math.min(...entries.map((h) => h.at)) < config.alertGroupMs) return [];
    held.clear();
    const together = new Map<string, T[]>();
    for (const entry of entries) {
      const key = JSON.stringify([entry.alert.project_id, toldBy(entry.alert, entry.rule)]);
      together.set(key, [...(together.get(key) ?? []), entry]);
    }
    return [...together.values()];
  };
  for (const group of ready(heldFiring)) {
    const { project_id: project } = group[0]!.alert;
    const { notice, titles } = await forProject(project, () => firingNotice(group, env));
    for (const [id, title] of titles) db.query("UPDATE incidents SET headline = ?, recovered = ? WHERE alert_id = ? AND ended IS NULL").run(title.title, title.recovered, id);
    const only = toldBy(group[0]!.alert, group[0]!.rule);
    if (only) await notifyChannels(notice, { project, only, alerts: [...titles.keys()] });
  }
  for (const group of ready(heldRecovered)) {
    forgetFiring(group.map(({ alert }) => alert.id));
    const only = toldBy(group[0]!.alert, group[0]!.rule);
    if (only) await notifyChannels(recoveredNotice(group), { project: group[0]!.alert.project_id, only });
  }
}

const UNCHECKED_MS = 5 * 60_000;
/** An alert that cannot be checked is a silence nobody chose. One message for all of a project, and one when it is over. */
async function sayUnchecked(now: number) {
  type Row = { id: string; name: string; project_id: string; rule: string; error: string | null; unchecked_since: number | null };
  const groupOf = (rows: Row[]) => [...Map.groupBy(rows, ({ project_id, rule }) => JSON.stringify([project_id, (JSON.parse(rule) as AlertRule).notify ?? ""])).values()];
  const names = (rows: Row[]) => `${rows.slice(0, 3).map(({ name }) => name).join(", ")}${rows.length > 3 ? ` and ${rows.length - 3} more` : ""}`;
  const count = (rows: Row[]) => (rows.length === 1 ? "one alert" : `${rows.length} alerts`);
  const to = ([row]: Row[]) => ({ project: row!.project_id, only: (JSON.parse(row!.rule) as AlertRule).notify });
  const mark = (rows: Row[], told: number) => rows.forEach(({ id }) => db.query("UPDATE alerts SET unchecked_told = ? WHERE id = ?").run(told, id));
  const links = [{ label: "Open alerts", url: `${config.publicUrl}/alerts` }];

  for (const rows of groupOf(db.query<Row, [number]>("SELECT * FROM alerts WHERE paused = 0 AND unchecked_told = 0 AND unchecked_since <= ?").all(now - UNCHECKED_MS))) {
    const title = `Vigie cannot check ${count(rows)}`;
    const why = `${names(rows)}: ${rows[0]!.error}`;
    mark(rows, 1);
    await notifyChannels({ tone: "warning", title, summary: `${why} Until it can, ${rows.length === 1 ? "it stays" : "they stay"} silent.`, fields: [{ label: "Since", at: Math.min(...rows.map((row) => row.unchecked_since!)) }], links }, to(rows));
  }
  for (const rows of groupOf(db.query<Row, []>("SELECT * FROM alerts WHERE unchecked_told = 1 AND unchecked_since IS NULL").all())) {
    mark(rows, 0);
    await notifyChannels({ tone: "resolved", title: `Vigie checks ${count(rows)} again`, summary: names(rows) }, to(rows));
  }
}

/** Alerts are written in the definitions folder, or applied from an app's own code. An applied one wins over a file of the same name. */
export function syncCodeAlerts() {
  const written = registry.alerts.map(({ id, name, family, when, above, below, sigma, quiet, window, notify, unit, condition, for: hold }) => ({ id, name, family, project: DEFAULT_PROJECT as string, rule: { when, above, below, sigma, quiet, window, notify, unit, condition, for: hold } satisfies AlertRule }));
  const alerts = new Map([...written, ...appliedAlerts()].map((alert) => [alert.id, alert]));
  // First what is asked: an alert about an address whose row is not there would look like one that left the code.
  // Files on disk belong to the server's operator, so they may watch internal addresses.
  const files = registry.monitors.map(({ id, name, url, expect, good = {} }) => ({ id, project: DEFAULT_PROJECT as string, name, url, expect, good, allowPrivate: true }));
  writeAddresses(new Map([...files, ...appliedProbes()].map((one) => [one.id, one])));
  for (const { id, rule } of alerts.values()) if (rule.when.source === "address") takeOver(id);
  for (const { id, project, name, family, rule } of alerts.values()) {
    db.query("INSERT INTO alerts (id, project_id, name, family, rule, managed_in) VALUES (?, ?, ?, ?, ?, 'code') ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, name = excluded.name, family = excluded.family, rule = excluded.rule, managed_in = 'code', last_checked = CASE WHEN rule = excluded.rule THEN last_checked END").run(id, project, name, family, JSON.stringify(rule));
  }
  for (const row of db.query<any, []>("SELECT id FROM alerts WHERE managed_in = 'code'").all()) {
    if (alerts.has(row.id)) continue;
    db.query("DELETE FROM alerts WHERE id = ?").run(row.id);
    forgetAddress(row.id);
  }
  pairAddresses();
}

export const fmt = (rule: AlertRule, value: number) => inUnit(value >= 100 ? Math.round(value) : Math.round(value * 10) / 10, rule.unit);

/** Kept with the alert and sent to its channel, where people read it who may not see who people are. */
const whyUnchecked = (error: unknown) =>
  error instanceof ClickHouseError && error.problem === "refused" ? (aboutTheText(error.raw) ?? UNSAID) : error instanceof HttpError ? error.text : error instanceof Error ? error.message : String(error);

const METRICS = ["metrics_gauge", "metrics_sum", "metrics_histogram"];
/** What it looks at waits on disk for the store: counted now, it would be too little. */
function waitsOnDisk({ when }: AlertRule, tables: readonly string[]) {
  // Vigie asks these itself, or keeps them beside the store.
  if (when.source === "address" || when.source === "new-error") return false;
  return tables.some((table) => METRICS.includes(table) === isOfMetrics(when));
}

/** One failed query marks its alert as failing to evaluate: it never hides as healthy. */
async function evaluateAlert(alert: any, env: string, now: number, onDisk: () => readonly string[]) {
  const rule: AlertRule = JSON.parse(alert.rule);
  try {
    const silent = rule.when.source === "question" ? groupsGoSilent({ isUnder: isUnder(rule), ask: rule.when.ask }) : null;
    if (silent) throw new Error(`${silent.says} ${silent.fix}`);
    const window = seconds(rule.window) * 1000;
    const isFiring = alert.state === "firing";
    const waited = onDisk();
    // Nothing at all is 0 when Vigie heard all along. A share or a duration of nothing has no value.
    const silence = saysZero(rule.when) ? await whyNotHeard(neededFor(rule, window, { breached: isUnder(rule), firing: true }, now), rule.when, env) : undefined;
    const { value, seen } = await readRule(rule, env, alert.id, silence === null);
    db.query("UPDATE alerts SET seen = ? WHERE id = ?").run(seen ? JSON.stringify(seen) : null, alert.id);
    /** Neither good nor bad: what fires goes on, and nobody is told. */
    const notKnown = (why: string) => void db.query("UPDATE alerts SET value = CASE WHEN state = 'firing' THEN value END, since = CASE WHEN state = 'firing' THEN since END, last_checked = ?, error = ?, unchecked_since = NULL WHERE id = ?").run(now, why, alert.id);
    if (value === null) {
      const last = isFiring && !silence ? await measuredLast(rule, env, now) : null;
      const why = silence ?? (isFiring ? last && unmeasuredSaid(last) : await whyNothing(rule.when, env));
      if (why) return notKnown(why);
      db.query("UPDATE alerts SET last_checked = ?, error = NULL, unchecked_since = NULL WHERE id = ?").run(now, alert.id);
      return;
    }
    const baseline = rule.sigma ? await anomalyBaseline(rule, env, now) : null;
    if (rule.sigma && !baseline) {
      db.query("UPDATE alerts SET value = ?, last_checked = ?, error = ?, unchecked_since = NULL WHERE id = ?").run(value, now, "Not enough history yet. This alert compares against the last 7 days and needs at least 24 windows.", alert.id);
      return;
    }
    const breached = rule.sigma ? (rule.sigma > 0 ? value > baseline!.line : value < baseline!.line) : rule.below !== undefined ? value < rule.below : value > (rule.above ?? Infinity);
    const why = await whyNotHeard(neededFor(rule, window, { breached, firing: isFiring }, now), rule.when, env);
    if (why) return notKnown(why);
    // Some of what came waits on disk. What is above its limit already is so with more of it, and anything else may change.
    const isSure = breached && !isUnder(rule) && saysZero(rule.when) && !(rule.when.source === "question" && rule.when.than);
    if (breached !== isFiring && !isSure && waitsOnDisk(rule, [...waited, ...onDisk()])) throw new Error(ON_DISK);
    const quiet = inQuietHours(rule.quiet, now) || (alert.quiet_until ?? 0) > now;
    const pendingSince = breached ? (alert.since ?? now) : null;
    const holdFor = seconds(rule.for ?? "0s") * 1000;
    const firing = breached && now - (pendingSince ?? now) >= holdFor;
    const happened = { project: alert.project_id, environment: env, about: alert.id, at: now, value, quiet };
    if (firing && alert.state !== "firing") {
      db.transaction(() => {
        // Looked at twice at once, it still has one incident.
        const { changes } = db.query("INSERT INTO incidents (alert_id, started, peak) SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM incidents WHERE alert_id = ? AND ended IS NULL)").run(alert.id, now, value, alert.id);
        if (changes) noteHappening({ kind: "alert.fired", ...happened });
      })();
      db.query("UPDATE alerts SET last_fired = ? WHERE id = ?").run(now, alert.id);
      if (quiet) db.query("UPDATE alerts SET quiet_pending = 1 WHERE id = ?").run(alert.id);
      else heldFiring.set(alert.id, { alert, rule, value, since: pendingSince ?? now, at: now });
    } else if (firing) {
      const open = db.query<{ started: number }, [string]>("SELECT started FROM incidents WHERE alert_id = ? AND ended IS NULL").get(alert.id);
      if (open && isWorse(rule, value, lastValue(alert.id, open.started) ?? 0)) noteHappening({ kind: "alert.worse", ...happened });
      db.query("UPDATE incidents SET peak = max(coalesce(peak, 0), ?) WHERE alert_id = ? AND ended IS NULL").run(value, alert.id);
      // A restart while a post was held must not lose the alert: still firing, nobody told and no message on its way, so hold it again.
      const told = db.query<{ notified: number }, [string]>("SELECT notified FROM incidents WHERE alert_id = ? AND ended IS NULL").get(alert.id);
      if (told && !told.notified && !alert.quiet_pending && !quiet && !heldFiring.has(alert.id) && !isWaiting(alert.id) && channelsFor(alert.project_id, toldBy(alert, rule) ?? []).length) heldFiring.set(alert.id, { alert, rule, value, since: pendingSince ?? now, at: now });
      // Quiet hours are over and it is still firing: this is the notification they held back.
      if (alert.quiet_pending && !quiet) {
        db.query("UPDATE alerts SET quiet_pending = 0 WHERE id = ?").run(alert.id);
        heldFiring.set(alert.id, { alert, rule, value, since: pendingSince ?? now, at: now, note: " It started while this alert was quiet." });
      }
    } else if (!breached && alert.state === "firing") {
      const open = db.query<{ started: number; headline: string | null; recovered: string | null }, [string]>("SELECT started, headline, recovered FROM incidents WHERE alert_id = ? AND ended IS NULL").get(alert.id);
      db.query("UPDATE incidents SET ended = ? WHERE alert_id = ? AND ended IS NULL").run(now, alert.id);
      // Nobody was told it fired, so there is nothing to take back. It stays in the incidents.
      // Fired and recovered inside the holding window: nobody was told, and now nobody needs to be.
      const neverSent = heldFiring.delete(alert.id);
      if (!alert.quiet_pending && !quiet && !neverSent) heldRecovered.set(alert.id, { alert, rule, value, since: pendingSince ?? now, at: now, started: (open && failedSince(alert.id, rule.when, open.started)) ?? open?.started ?? now, title: open?.headline ?? "", recoveredTitle: open?.recovered ?? "" });
      db.query("UPDATE alerts SET quiet_pending = 0 WHERE id = ?").run(alert.id);
    }
    db.query("UPDATE alerts SET state = ?, value = ?, since = ?, last_checked = ?, error = NULL, unchecked_since = NULL WHERE id = ?").run(firing ? "firing" : "ok", value, pendingSince, now, alert.id);
  } catch (error) {
    const why = whyUnchecked(error);
    db.query("UPDATE alerts SET error = ?, last_checked = ?, unchecked_since = coalesce(unchecked_since, ?) WHERE id = ?").run(why.slice(0, 300), now, now, alert.id);
  }
}

/** One was just written, or changed what it looks at: nobody waits half a minute to read its first value. */
export const isUnread = () => db.query("SELECT 1 FROM alerts WHERE paused = 0 AND last_checked IS NULL LIMIT 1").get() !== null;

const ON_DISK = "What came last still waits on disk for ClickHouse, so this would count too little.";
/** Side by side, or one slow alert makes all the others late. */
const TOGETHER = 4;
/** Evaluates every alert, each on its own project, then sends what is new and what is still waiting. */
export async function evaluateAlerts(/** The tables with rows that wait on disk for the store. */ onDisk: () => readonly string[] = () => []) {
  syncCodeAlerts();
  const env = config.alertEnvironment;
  const now = Date.now();
  const alerts = db.query<any, []>("SELECT * FROM alerts WHERE paused = 0").all().values();
  const next = async () => {
    for (const alert of alerts) await forProject(alert.project_id, () => evaluateAlert(alert, env, now, onDisk));
  };
  await Promise.all(Array.from({ length: TOGETHER }, next));
  await sayUnchecked(now);
  await flushNotices(env, now);
  await sendWaiting(now);
}
