import { query } from "../lib/clickhouse.ts";
import { accountName, loadPeople } from "../lib/appdb.ts";
import { forgetAddress, monitorOf, pairAddresses, watchedIn } from "../state/addresses.ts";
import { checkMonitorUrl, mayUsePrivateAddress } from "../lib/checked-url.ts";
import { webAddress } from "../lib/web-address.ts";
import { alertHistory, evaluateRule, notifyChannels, syncCodeAlerts, anomalyBaseline, sigmaLine } from "../alerts.ts";
import { registry } from "../extensions/index.ts";
import { audit, changed } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { issueOf, partsOf, TIMES } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";
import type { AlertRule, AlertWhen, RuleDefinition } from "../../sdk/v1.ts";
import { can } from "../access/can.ts";
import { allow } from "../access/door.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { forEveryone } from "../access/asking.ts";
import { nowReading } from "../access/reading.ts";
import { type Doer } from "../access/types.ts";
import { config } from "../config.ts";
import { definitionsOf } from "../definitions/store.ts";
import { groupsGoSilent, isUnder, isWatched } from "../definitions/watching.ts";
import { problemOf } from "../query/index.ts";
import { withItsMetric } from "../query/metric-names.ts";
import { muteRuleFor } from "../state/issues.ts";
import { declareRelease } from "../state/releases.ts";
import { inFull } from "./made-metrics.ts";
import { madeByOf } from "./markers.ts";
import { checkConsoleSql } from "./metrics.ts";
import { sourceAround } from "../lib/source.ts";
import { admit, projectHere, toChange, toCreate } from "./place.ts";
import { bucketOf, dt, fillTime, HttpError, route, scopeOf, scopeParams, type Actor, type ScopeInput } from "./http.ts";

export type IssueDb = { project_id: string; resolved_at: number | null; linear_url: string | null; muted_by: string | null; fingerprint: string; name: string; message: string; service: string; environment: string; entry: string; status: "open" | "resolved" | "archived"; priority: "high" | "medium" | "low"; assignee: string | null; regressed: number; regressed_in: string | null; first_seen: number; last_seen: number; events: number; archived_until: number | null; why: string | null; fix: string | null; link: string | null; stack: string | null };

export async function issueDetail(input: ScopeInput & { fp: string }) {
  const scope = scopeOf(input, 60);
  const issue = readable().query<IssueDb, [string]>("SELECT * FROM issues WHERE fingerprint = ?").get(issueOf(input.fp));
  if (!issue) throw new HttpError(404, "This issue does not exist.");
  const fps = partsOf(issue.fingerprint);
  const params = { ...scopeParams(scope), fps };
  await loadPeople();
  const [series, accounts, latest, reach] = await Promise.all([
    query<{ t: number; ok: number; error: number }>(`SELECT ${bucketOf("Timestamp")} AS t, 0 AS ok, ${TIMES} AS error FROM logs WHERE Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Fingerprint IN {fps:Array(String)} GROUP BY t ${fillTime}`, { params }),
    query<{ id: string; n: number }>(`SELECT AccountId AS id, ${TIMES} AS n FROM logs WHERE Timestamp >= toDateTime64({from:String}, 3) AND Fingerprint IN {fps:Array(String)} AND id != '' GROUP BY id ORDER BY n DESC LIMIT 12`, { params }),
    query<{ id: string; traceId: string; taskId: string; kind: string; t: number; stack: string }>(`SELECT EventId AS id, TraceId AS traceId, TaskId AS taskId, Kind AS kind, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS t, LogAttributes['error.stack'] AS stack FROM logs WHERE Fingerprint IN {fps:Array(String)} ORDER BY Timestamp DESC LIMIT 1`, { params }),
    query<{ people: number; n: number }>(`SELECT uniqExactIf(UserId, UserId != '') AS people, ${TIMES} AS n FROM logs WHERE Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Fingerprint IN {fps:Array(String)}`, { params }),
  ]);
  const activity = readable().query<{ id: number; at: number; actor: string; action: string; note: string | null }, [string]>("SELECT id, at, actor, action, note FROM issue_activity WHERE fingerprint = ? ORDER BY at DESC LIMIT 50").all(issue.fingerprint);
  const versions = await query<{ version: string }>("SELECT argMax(ServiceVersion, Timestamp) AS version FROM logs WHERE Fingerprint IN {fps:Array(String)} AND Timestamp >= now() - INTERVAL 30 DAY", { params: { fps } }).catch(() => []);
  const source = await sourceAround(issue.stack || latest[0]?.stack, versions[0]?.version).catch(() => null);
  const verification = issue.resolved_at ? await fixCheck(issue, issue.fingerprint) : null;
  const muteRule = issue.muted_by ? readable().query<{ id: string; pattern: string; reason: string }, [string]>("SELECT id, pattern, reason FROM mute_rules WHERE id = ?").get(issue.muted_by) : null;
  return { ...issue, series, people: Number(reach[0]?.people ?? 0), inRange: Number(reach[0]?.n ?? 0), accounts: accounts.map((a) => ({ ...a, name: accountName(a.id) || a.id })), latest: latest[0] ?? null, activity, source, verification, muteRule, linearReady: Boolean(config.linear.apiKey && config.linear.teamId) };
}

/** Did it stay away? Only a version shipped after the fix can say so: quiet with no release proves nothing. */
export async function fixCheck(issue: { service: string; environment: string; resolved_at?: number | null }, fp: string) {
  const since = issue.resolved_at ?? 0;
  const params = { since: dt(since), fps: partsOf(fp), service: issue.service, env: issue.environment };
  const [events, versions] = await Promise.all([
    query<{ n: number; version: string }>(`SELECT ${TIMES} AS n, argMin(ServiceVersion, Timestamp) AS version FROM logs WHERE Timestamp >= toDateTime64({since:String}, 3) AND Fingerprint IN {fps:Array(String)}`, { params }),
    query<{ version: string; first: number; last: number }>("SELECT ServiceVersion AS version, toUnixTimestamp(min(Timestamp)) * 1000 AS first, toUnixTimestamp(max(Timestamp)) * 1000 AS last FROM logs WHERE ServiceName = {service:String} AND Environment = {env:String} AND Timestamp >= toDateTime64({since:String}, 3) GROUP BY version ORDER BY first", { params }),
  ]);
  const before = await query<{ version: string }>("SELECT argMax(ServiceVersion, Timestamp) AS version FROM logs WHERE ServiceName = {service:String} AND Environment = {env:String} AND Timestamp < toDateTime64({since:String}, 3) AND Timestamp >= toDateTime64({since:String}, 3) - INTERVAL 7 DAY", { params });
  const shipped = versions.filter((v) => v.version && v.version !== before[0]?.version);
  const after = Number(events[0]?.n ?? 0);
  const state: "came-back" | "fixed" | "waiting" = after > 0 ? "came-back" : shipped.length ? "fixed" : "waiting";
  return { state, since, events: after, cameBackIn: after > 0 ? (events[0]?.version ?? "") : "", shipped: shipped.map((v) => v.version) };
}

export function muteLike(input: { fp: string; reason: string; pattern?: string; everywhere?: boolean }, actor: Actor) {
  const fp = issueOf(input.fp);
  const issue = toChange<IssueDb>(actor, "issues:write", "issues", fp);
  if (!input.reason.trim()) throw new HttpError(400, "Say why this is muted.");
  if (input.everywhere) allow(actor.access, "issues:write", { project: issue.project_id });
  const id = crypto.randomUUID();
  const pattern = input.pattern?.trim() || issue.name;
  db.query("INSERT INTO mute_rules (id, project_id, pattern, service, environment, reason, created_by, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)").run(id, issue.project_id, pattern, input.everywhere ? null : issue.service, input.everywhere ? null : issue.environment, input.reason, actor.name, Date.now());
  const rules = [{ id, pattern, service: input.everywhere ? null : issue.service, environment: input.everywhere ? null : issue.environment }];
  for (const row of readable().query<IssueDb, [string]>("SELECT * FROM issues WHERE project_id = ? AND muted_by IS NULL").all(issue.project_id)) {
    if (muteRuleFor(row.name, row.message, row.service, row.environment, rules)) db.query("UPDATE issues SET muted_by = ? WHERE fingerprint = ?").run(id, row.fingerprint);
  }
  audit(actor, "Muted issues", { target: { type: "mute", id, name: pattern }, permission: "issues:write", at: { project: issue.project_id, ...(!input.everywhere && { environment: issue.environment }) }, reason: input.reason });
  return { id };
}

export function unmute(input: { id: string }, actor: Actor) {
  const rule = toChange<{ project_id: string; environment: string | null; pattern: string }>(actor, "issues:write", "mute_rules", input.id);
  db.query("UPDATE issues SET muted_by = NULL WHERE muted_by = ?").run(input.id);
  db.query("DELETE FROM mute_rules WHERE id = ?").run(input.id);
  audit(actor, "Unmuted issues", { target: { type: "mute", id: input.id, name: rule.pattern }, permission: "issues:write", at: { project: rule.project_id, ...(rule.environment && { environment: rule.environment }) } });
  return { ok: true };
}

const onIssue = (issue: IssueDb) => ({ target: { type: "issue", id: issue.fingerprint, name: issue.name }, permission: "issues:write", at: { project: issue.project_id, environment: issue.environment } }) as const;

/** Files the issue in Linear once. The key stays on the server and is never returned. */
export async function createLinearIssue(input: { fp: string }, actor: Actor) {
  const fp = issueOf(input.fp);
  const issue = toChange<IssueDb>(actor, "issues:write", "issues", fp);
  if (issue.linear_url) return { url: issue.linear_url };
  if (!config.linear.apiKey || !config.linear.teamId) throw new HttpError(400, "Linear is not set up. Set VIGIE_LINEAR_API_KEY and VIGIE_LINEAR_TEAM_ID.");
  const description = [issue.message, issue.why ? `Why: ${issue.why}` : "", issue.fix ? `Fix: ${issue.fix}` : "", `${config.publicUrl}/issues/${issue.fingerprint}`].filter(Boolean).join("\n\n");
  const response = await fetch(config.linear.url, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: config.linear.apiKey },
    body: JSON.stringify({ query: "mutation($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { url } } }", variables: { input: { teamId: config.linear.teamId, title: issue.name, description } } }),
    signal: AbortSignal.timeout(10_000),
  });
  const body = (await response.json().catch(() => ({}))) as { data?: { issueCreate?: { issue?: { url?: string } } } };
  const url = webAddress(body.data?.issueCreate?.issue?.url);
  if (!url) throw new HttpError(502, `Linear refused the issue (${response.status}).`);
  db.query("UPDATE issues SET linear_url = ? WHERE fingerprint = ?").run(url, fp);
  db.query("INSERT INTO issue_activity (fingerprint, at, actor, action, note) VALUES (?, ?, ?, ?, ?)").run(fp, Date.now(), actor.name, "Created a Linear issue", url);
  audit(actor, "Created a Linear issue", onIssue(issue));
  return { url };
}

/**
 * What a person or an agent typed for the clock to ask, which reads everything. SQL needs the right to type it, obeys the
 * console's limits, and is written on its own; a question names only what whoever writes it may see. What code defines is trusted.
 * `was` is what the alert asks now: only its own address may stay on the private network, and Vigie alone says which row it is.
 */
export function checkTypedRule(rule: AlertRule, by: Doer, environment = config.alertEnvironment, was?: AlertWhen) {
  const { when } = rule;
  const silent = when.source === "question" ? groupsGoSilent({ isUnder: isUnder(rule), ask: when.ask }) : null;
  if (silent) throw new HttpError(400, `${silent.says} ${silent.fix}`);
  if (when.source === "address") {
    const own = was?.source === "address" ? was : undefined;
    if (when.monitor !== undefined && when.monitor !== own?.monitor) throw new HttpError(400, "This address is not one of this project.");
    return void checkMonitorUrl(when.url, when.url === own?.url || mayUsePrivateAddress(by));
  }
  if (when.source === "sql") {
    admit(by, "sql:run", environment);
    return void checkConsoleSql(when.sql);
  }
  if (!isWatched(when)) return;
  const project = projectHere() ?? DEFAULT_PROJECT;
  const now = Date.now();
  const mine = can(by.access, "personal-data:read", { project, environment });
  const asked = when.source === "late" ? { ...when.runs, rows: [], limit: 1 } : when.ask;
  const problem = problemOf(asked, {
    vocabulary: withItsMetric(definitionsOf(project).manifest, asked),
    environment,
    time: { from: now - 60_000, to: now, now },
    reads: nowReading(),
    sees: mine ? { people: "shown", sql: false } : { people: (id) => id, sql: false },
  });
  if (problem) throw new HttpError(400, [problem.says, problem.fix].filter(Boolean).join(" "));
}

export function updateAlert({ rule: typed, ...input }: { id: string; name?: string; family?: string; rule?: AlertRule }, actor: Actor) {
  const alert = toChange<AlertDb>(actor, "alerts:write", "alerts", input.id);
  if (alert.managed_in === "code") throw new HttpError(400, "This alert lives in code. Edit its file.");
  const oldRule = JSON.parse(alert.rule) as AlertRule;
  const rule = typed && inFull(typed);
  if (rule) {
    checkTypedRule(rule, actor, config.alertEnvironment, oldRule.when);
    const { when } = oldRule;
    if (JSON.stringify(when) !== JSON.stringify(rule.when) && [when.source, rule.when.source].includes("address")) {
      toCreate(actor, "alerts:write", "monitors");
      if (when.source === "address" && monitorOf(alert.id, when)?.managed_in === "code") throw new HttpError(409, "This address is written in code. Change it there.");
      if (when.source !== rule.when.source) throw new HttpError(400, "Make another alert for it: what this one found would be lost.");
    }
  }
  db.query("UPDATE alerts SET name = ?, family = ?, rule = ? WHERE id = ?").run(input.name ?? alert.name, input.family ?? alert.family, rule ? JSON.stringify(rule) : alert.rule, input.id);
  audit(actor, "Changed an alert", { target: { type: "alert", id: alert.id, name: alert.name }, permission: "alerts:write", at: { project: alert.project_id }, changes: changed(alert, { name: input.name, family: input.family, rule: rule && JSON.stringify(rule) }) });
  // Whom it tells, and when it is quiet, change nothing of what it measured.
  const measured = ({ notify: _notify, quiet: _quiet, condition: _condition, ...rule }: AlertRule) => JSON.stringify(rule);
  if (rule && measured(rule) !== measured(oldRule)) db.query("UPDATE alerts SET last_checked = NULL, value = NULL, seen = NULL WHERE id = ?").run(alert.id);
  pairAddresses();
  if (rule?.when.source === "address" && !(oldRule.when.source === "address" && rule.when.url === oldRule.when.url)) db.query("UPDATE monitors SET allow_private = ? WHERE id = ?").run(mayUsePrivateAddress(actor) ? 1 : 0, rule.when.monitor ?? alert.id);
  return { ok: true };
}

export function createProductionRule(input: Omit<RuleDefinition, "id">, actor: Actor) {
  if (!input.name?.trim()) throw new HttpError(400, "An alert needs a name.");
  if (input.atMost === undefined && input.exactly === undefined) throw new HttpError(400, "Give a bound: atMost or exactly.");
  const project = toCreate(actor, "alerts:write", "production_rules");
  const id = crypto.randomUUID();
  db.query("INSERT INTO production_rules (id, project_id, name, definition, created_by, at) VALUES (?, ?, ?, ?, ?, ?)").run(id, project, input.name, JSON.stringify(input), actor.name, Date.now());
  audit(actor, "Wrote a limit inside each request", { target: { type: "rule", id, name: input.name }, permission: "alerts:write", at: { project } });
  return { id };
}

/** Only one written here: the code keeps its own. */
export function deleteProductionRule(id: string, actor: Actor) {
  const rule = toChange<{ project_id: string; name: string }>(actor, "alerts:write", "production_rules", id);
  const watching = readable().query<{ name: string; rule: string }, []>("SELECT name, rule FROM alerts").all().find((alert) => { const { when } = JSON.parse(alert.rule) as AlertRule; return when.source === "rule-violation" && when.rule === id; });
  if (watching) throw new HttpError(409, `The alert "${watching.name}" watches it. Delete that one first.`);
  db.query("DELETE FROM production_rules WHERE id = ?").run(id);
  audit(actor, "Deleted a limit inside each request", { target: { type: "rule", id, name: rule.name }, permission: "alerts:write", at: { project: rule.project_id } });
  return { ok: true };
}

const appRules = () => readable().query<{ id: string; definition: string }, []>("SELECT id, definition FROM production_rules").all().map((row) => ({ ...(JSON.parse(row.definition) as RuleDefinition), id: row.id }));

export type Priority = "high" | "medium" | "low";
const GAVE = "Priority set to ";
const TOOK_BACK = "Priority removed";
/** Only what someone decided. Every issue has a priority in its row, but most of them are what Vigie supposed from the environment. */
export function givenPriorities(): Map<string, Priority> {
  const said = readable().query<{ fp: string; action: string }, [string, string]>("SELECT fingerprint AS fp, action FROM issue_activity WHERE action = ? OR action LIKE ? || '%' ORDER BY id").all(TOOK_BACK, GAVE);
  const last = new Map(said.map(({ fp, action }) => [fp, action]));
  return new Map([...last].flatMap(([fp, action]) => (action === TOOK_BACK ? [] : [[fp, action.slice(GAVE.length) as Priority] as const])));
}

export function updateIssue(input: { fp: string; status?: "open" | "resolved" | "archived"; days?: number; /** Null takes it back. */ priority?: Priority | null; assignee?: string | null; comment?: string }, actor: Actor) {
  const fp = issueOf(input.fp);
  const issue = toChange<IssueDb>(actor, "issues:write", "issues", fp);
  /** The words for this issue's own history, and the ones every issue shares in the audit log. */
  const note = (shown: string, logged: string, changes: Partial<Omit<IssueDb, "priority"> & { priority: Priority | null }> = {}, text?: string) => {
    db.query("INSERT INTO issue_activity (fingerprint, at, actor, action, note) VALUES (?, ?, ?, ?, ?)").run(fp, Date.now(), actor.name, shown, text ?? null);
    audit(actor, logged, { ...onIssue(issue), changes: changed(issue, changes) });
  };
  if (input.status === "resolved") {
    db.query("UPDATE issues SET status = 'resolved', regressed = 0, resolved_at = ? WHERE fingerprint = ?").run(Date.now(), fp);
    note("Resolved", "Resolved an issue", { status: input.status });
  } else if (input.status === "archived") {
    db.query("UPDATE issues SET status = 'archived', archived_until = ? WHERE fingerprint = ?").run(Date.now() + (input.days ?? 1) * 86_400_000, fp);
    note(`Archived for ${input.days ?? 1} day`, "Archived issue", { status: input.status });
  } else if (input.status === "open") {
    db.query("UPDATE issues SET status = 'open', archived_until = NULL WHERE fingerprint = ?").run(fp);
    note("Reopened", "Reopened an issue", { status: input.status });
  }
  if (input.priority !== undefined) {
    db.query("UPDATE issues SET priority = ? WHERE fingerprint = ?").run(input.priority ?? (issue.environment === "PRD" ? "high" : "medium"), fp);
    note(input.priority ? GAVE + input.priority : TOOK_BACK, "Changed an issue's priority", { priority: input.priority });
  }
  if (input.assignee !== undefined) {
    db.query("UPDATE issues SET assignee = ? WHERE fingerprint = ?").run(input.assignee || null, fp);
    note(input.assignee ? `Assigned to ${input.assignee}` : "Unassigned", "Assigned an issue", { assignee: input.assignee || null });
  }
  if (input.comment) note("Commented", "Commented on an issue", {}, input.comment.slice(0, 2000));
  return { ok: true };
}

type AlertDb = { id: string; project_id: string; name: string; family: string; rule: string; managed_in: "code" | "app"; paused: number; state: "ok" | "firing"; value: number | null; since: number | null; last_fired: number | null; last_checked: number | null; error: string | null };

export function alerts() {
  syncCodeAlerts();
  const firedIn30d = new Map(readable().query<{ id: string; n: number }, [number]>("SELECT alert_id AS id, count(*) AS n FROM incidents WHERE started >= ? GROUP BY alert_id").all(Date.now() - 30 * 86_400_000).map((row) => [row.id, row.n]));
  return readable().query<AlertDb, []>("SELECT * FROM alerts ORDER BY CASE state WHEN 'firing' THEN 0 ELSE 1 END, name").all().map((a) => ({ ...a, rule: JSON.parse(a.rule) as AlertRule, fired30d: firedIn30d.get(a.id) ?? 0 }));
}

export async function alertDetail(input: ScopeInput & { id: string }) {
  syncCodeAlerts();
  const alert = readable().query<AlertDb, [string]>("SELECT * FROM alerts WHERE id = ?").get(input.id);
  if (!alert) throw new HttpError(404, "This alert does not exist.");
  const rule = JSON.parse(alert.rule) as AlertRule;
  const scope = { ...scopeOf(input), from: Date.now() - 30 * 86_400_000, to: Date.now() };
  const baseline = rule.sigma ? await anomalyBaseline(rule, scope.env).catch(() => null) : null;
  return { ...alert, rule, threshold: baseline?.line ?? rule.above ?? rule.below ?? null, history: await alertHistory(rule, scope, input.id).catch(() => []), incidents: readable().query<{ id: number; alert_id: string; started: number; ended: number | null; peak: number | null; note: string | null }, [string]>("SELECT * FROM incidents WHERE alert_id = ? ORDER BY started DESC LIMIT 50").all(input.id), file: registry.alerts.find((a) => a.id === input.id)?.file ?? "" };
}

export async function alertPreview({ rule: typed, ...input }: ScopeInput & { rule: AlertRule }, actor: Actor) {
  const rule = inFull(typed);
  checkTypedRule(rule, actor, input.env, watchedIn(projectHere() ?? DEFAULT_PROJECT, rule.when));
  const scope = { ...scopeOf(input), from: Date.now() - 7 * 86_400_000, to: Date.now() };
  const history = await alertHistory(rule, scope);
  const baseline = rule.sigma ? sigmaLine(history.map((p: { v: number }) => Number(p.v)), rule.sigma) : null;
  const limit = rule.sigma ? (baseline?.line ?? Infinity) : (rule.above ?? Infinity);
  let fired = 0;
  let above = false;
  for (const point of history) {
    const over = isUnder(rule) ? point.v < (rule.below ?? limit) : point.v > limit;
    if (over && !above) fired++;
    above = over;
  }
  return { history, fired, enoughHistory: !rule.sigma || baseline !== null, threshold: rule.sigma ? (baseline?.line ?? null) : (rule.above ?? rule.below ?? null), value: await evaluateRule(rule, scope.env).catch(() => null) };
}

/** Its name, as an address people can read. A second one with that name gets a number. */
function freeId(name: string) {
  const base = name.normalize("NFD").replace(/[\u0300-\u036F]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "alert";
  const taken = db.query<{ id: string }, [string]>("SELECT id FROM alerts WHERE id = ?");
  // "new" is the address of the page that makes them.
  for (let n = base === "new" ? 2 : 1; ; n++) { const id = n === 1 ? base : `${base}-${n}`; if (!taken.get(id)) return id; }
}

export function createAlert({ rule: typed, ...input }: { name: string; family: string; rule: AlertRule }, actor: Actor) {
  if (!input.name.trim()) throw new HttpError(400, "An alert needs a name.");
  const rule = inFull(typed);
  checkTypedRule(rule, actor);
  const project = toCreate(actor, "alerts:write", "alerts");
  if (rule.when.source === "address") toCreate(actor, "alerts:write", "monitors");
  const id = freeId(input.name);
  db.query("INSERT INTO alerts (id, project_id, name, family, rule, managed_in) VALUES (?, ?, ?, ?, ?, 'app')").run(id, project, input.name, input.family, JSON.stringify(rule));
  pairAddresses();
  if (rule.when.source === "address") db.query("UPDATE monitors SET allow_private = ? WHERE id = ?").run(mayUsePrivateAddress(actor) ? 1 : 0, rule.when.monitor ?? id);
  audit(actor, "Created an alert", { target: { type: "alert", id, name: input.name }, permission: "alerts:write", at: { project } });
  return { id };
}

export function pauseAlert(input: { id: string; paused: boolean }, actor: Actor) {
  const alert = toChange<AlertDb>(actor, "alerts:write", "alerts", input.id);
  db.query("UPDATE alerts SET paused = ? WHERE id = ?").run(input.paused ? 1 : 0, input.id);
  pairAddresses();
  audit(actor, input.paused ? "Paused an alert" : "Resumed an alert", { target: { type: "alert", id: alert.id, name: alert.name }, permission: "alerts:write", at: { project: alert.project_id } });
  return { ok: true };
}

export async function testAlert(id: string, actor: Actor) {
  const alert = toChange<AlertDb>(actor, "alerts:write", "alerts", id);
  return notifyChannels({ tone: "info", title: `Test: ${alert.name}`, summary: "This is a test. Nothing is wrong.", links: [{ label: "Open alert", url: `${config.publicUrl}/alerts/${alert.id}` }] }, { project: alert.project_id });
}

export function deleteAlert(id: string, actor: Actor) {
  const alert = toChange<AlertDb>(actor, "alerts:write", "alerts", id);
  if (alert.managed_in === "code") throw new HttpError(409, `This alert is defined in code. Edit ${registry.alerts.find((a) => a.id === id)?.file ?? "its file"}.`);
  const { when } = JSON.parse(alert.rule) as AlertRule;
  const address = when.source === "address" ? monitorOf(id, when) : null;
  if (address?.managed_in === "code") throw new HttpError(409, "Its address is written in code. Remove it there, or pause this alert.");
  db.query("DELETE FROM incident_activity WHERE incident_id IN (SELECT id FROM incidents WHERE alert_id = ?)").run(id);
  db.query("DELETE FROM incidents WHERE alert_id = ?").run(id);
  db.query("DELETE FROM alerts WHERE id = ?").run(id);
  if (address) forgetAddress(address.id);
  audit(actor, "Deleted an alert", { target: { type: "alert", id: alert.id, name: alert.name }, permission: "alerts:write", at: { project: alert.project_id } });
  return { ok: true };
}

const SLO_WINDOW = 30 * 86_400_000;

async function sloValue(good: string, total: string, from: number, to: number, env: string) {
  const expand = (sql: string) => sql.replaceAll("$__from", "{from:String}").replaceAll("$__to", "{to:String}").replaceAll("$__env", "{env:String}");
  const iso = (t: number) => new Date(t).toISOString().slice(0, 19).replace("T", " ");
  const params = { from: iso(from), to: iso(to), env };
  const [[g], [t]] = await Promise.all([query<{ v: number }>(expand(good), { params }), query<{ v: number }>(expand(total), { params })]);
  return { good: Number(g?.v ?? 0), total: Number(t?.v ?? 0) };
}

const sloCache = new Map<string, { at: number; value: ReturnType<typeof computeSlos> }>();

/** Objectives cover 30 days and move slowly: one minute of cache spares about 120 queries per open. */
export function slos(input: { env: string }) {
  // Each project has its own, and one page that leaves must not fail it for the others.
  const what = nowReading();
  if (what === "nothing" || (typeof what === "object" && what.environments && !what.environments.has(input.env))) return Promise.resolve([]);
  const key = `${typeof what === "string" ? what : what.project.id}:${input.env}`;
  const cached = sloCache.get(key);
  if (cached && Date.now() - cached.at < 60_000) return cached.value;
  const value = forEveryone(() => computeSlos(input));
  sloCache.set(key, { at: Date.now(), value });
  value.catch(() => sloCache.delete(key));
  return value;
}

function computeSlos(input: { env: string }) {
  const now = Date.now();
  return Promise.all(
    (registry.catalog.slos ?? []).map(async (slo) => {
      const [month, hour, ...days] = await Promise.all([
        sloValue(slo.good, slo.total, now - SLO_WINDOW, now, input.env),
        sloValue(slo.good, slo.total, now - 3_600_000, now, input.env),
        ...Array.from({ length: 14 }, (_, day) => {
          const from = now - (14 - day) * 86_400_000;
          return sloValue(slo.good, slo.total, from, from + 86_400_000, input.env);
        }),
      ]);
      const budget = 100 - slo.objective;
      const failedShare = month.total ? (1 - month.good / month.total) * 100 : 0;
      const hourShare = hour.total ? (1 - hour.good / hour.total) * 100 : 0;
      const left = budget > 0 ? 100 - (failedShare / budget) * 100 : 0;
      const burn = budget > 0 ? hourShare / budget : 0;
      const state: "burning" | "watch" | "healthy" = left <= 0 || burn >= 2 ? "burning" : left < 50 || burn >= 1 ? "watch" : "healthy";
      const daysLeft = burn > 0 && left > 0 ? (left / 100) * 30 / burn : null;
      return { id: slo.id, name: slo.name, objective: slo.objective, left, burn, daysLeft, attained: month.total ? (month.good / month.total) * 100 : 100, total: month.total, daily: days.map((d) => (d.total ? (d.good / d.total) * 100 : null)), state };
    }),
  );
}

export async function rules(input: ScopeInput, all: readonly RuleDefinition[] = [...(registry.catalog.rules ?? []), ...appRules()]) {
  const scope = scopeOf(input);
  const params = scopeParams(scope);
  return Promise.all(
    all.map(async (rule) => {
      const local: Record<string, string | number | string[] | undefined> = { ...params };
      const entry: string[] = ["Timestamp >= toDateTime64({from:String}, 3)", "Timestamp <= toDateTime64({to:String}, 3)", "Environment = {env:String}"];
      if (rule.entry.taskKind) {
        local.kind = rule.entry.taskKind;
        entry.push("Kind = 'task'", "TaskKind = {kind:String}");
      } else {
        entry.push("Kind = 'request'");
        if (rule.entry.route) {
          local.route = rule.entry.route;
          entry.push("Route = {route:String}");
        }
        if (rule.entry.method) {
          local.method = rule.entry.method;
          entry.push("Method = {method:String}");
        }
      }
      const spanFilter = rule.statement ? "positionCaseInsensitive(DbStatement, {statement:String}) > 0" : rule.host ? "PeerHost = {host:String}" : rule.aiCalls ? "SpanAttributes['ai.model'] != ''" : "DbStatement != ''";
      if (rule.statement) local.statement = rule.statement;
      if (rule.host) local.host = rule.host;
      const limit = rule.exactly !== undefined ? `n != ${Number(rule.exactly)}` : `n > ${Number(rule.atMost ?? 0)}`;
      const [[checked], [violated]] = await Promise.all([
        query<{ n: number }>(`SELECT count() AS n FROM logs WHERE ${entry.join(" AND ")}`, { params: local }),
        query<{ v: number; most: number; last: number; traceId: string; recent: [string, number, number][] }>(`SELECT countIf(${limit}) AS v, max(n) AS most, maxIf(ended, ${limit}) AS last, argMaxIf(TraceId, ended, ${limit}) AS traceId, arraySlice(arrayReverseSort(one -> one.2, groupArrayIf(5000)((TraceId, ended, n), ${limit})), 1, 12) AS recent FROM (SELECT TraceId, count() AS n, toUnixTimestamp(max(Timestamp)) * 1000 AS ended FROM spans WHERE Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND ${spanFilter} AND TraceId IN (SELECT TraceId FROM logs WHERE ${entry.join(" AND ")}) GROUP BY TraceId)`, { params: local }),
      ]);
      const state: "unchecked" | "violated" | "holding" = !checked?.n ? "unchecked" : violated?.v ? "violated" : "holding";
      return { id: rule.id, name: rule.name, entry: rule.entry, checked: checked?.n ?? 0, violated: violated?.v ?? 0, most: violated?.most ?? 0, atMost: rule.exactly ?? rule.atMost ?? 0, noun: rule.host || rule.aiCalls ? "call" : "query", last: violated?.last ?? 0, traceId: violated?.traceId ?? "", recent: (violated?.recent ?? []).map(([trace, at, n]) => ({ trace, at: Number(at), n: Number(n) })), state };
    }),
  );
}

type RouteLatency = { route: string; requests: number; p95: number };
type ReleaseSide = { requests: number; failed: number; routes: RouteLatency[] };

/** A new process answers its first calls slowly while it warms up. That is every release, not this one. */
const WARM_UP_MS = 5 * 60_000;
const MIN_REQUESTS = 20;
const MIN_FAILURES = 3;
const MIN_SLOWDOWN_MS = 200;

/**
 * Each route is compared with itself: the overall p95 moves with which pages people happen to open.
 * A route needs enough calls on both sides, and a slowdown a person would notice.
 */
export function releaseVerdict(before: ReleaseSide, after: ReleaseSide, cameBack: number) {
  const known = new Map(before.routes.map((route) => [route.route, route]));
  const slower = after.routes.flatMap((route) => {
    const was = known.get(route.route);
    if (!was || was.requests < MIN_REQUESTS || route.requests < MIN_REQUESTS) return [];
    return route.p95 >= was.p95 * 1.5 && route.p95 - was.p95 >= MIN_SLOWDOWN_MS ? [{ route: route.route, before: was.p95, after: route.p95 }] : [];
  });
  const rate = (side: ReleaseSide) => (side.requests ? (side.failed / side.requests) * 100 : 0);
  const failing = after.failed >= MIN_FAILURES && rate(after) > rate(before) * 1.5 + 0.5;
  const verdict: "unknown" | "regression" | "changed" | "clean" =
    before.requests < MIN_REQUESTS || after.requests < MIN_REQUESTS ? "unknown" : failing || slower.length ? "regression" : cameBack ? "changed" : "clean";
  return { verdict, slower };
}

export async function releases(input: { env: string }) {
  const { env } = input;
  const params = { env };
  const [versions, running] = await Promise.all([
    query<{ version: string; first: number; last: number }>(`SELECT ServiceVersion AS version, toUnixTimestamp(min(Timestamp)) * 1000 AS first, toUnixTimestamp(max(Timestamp)) * 1000 AS last FROM logs WHERE Environment = {env:String} AND version != '' GROUP BY version ORDER BY first DESC LIMIT 20`, { params }),
    query<{ service: string; version: string; instances: number }>(`SELECT ServiceName AS service, argMax(ServiceVersion, Timestamp) AS version, uniqExact(InstanceId) AS instances FROM logs WHERE Environment = {env:String} AND Timestamp >= now() - INTERVAL 15 MINUTE GROUP BY service ORDER BY service`, { params }),
  ]);
  const declared = new Map(readable().query<{ version: string; declared_by: string }, [string]>("SELECT version, declared_by FROM deployments WHERE environment = ?").all(env).map((d) => [d.version, d.declared_by]));
  const measure = async (from: number, to: number) => {
    const [row] = await query<{ n: number; e: number; p95: number }>(`SELECT sum(Requests) AS n, sumIf(Requests, StatusClass >= 500) AS e, quantilesTDigestMerge(0.5, 0.95, 0.99)(Quantiles)[2] AS p95 FROM req_1m WHERE Minute >= toDateTime({from:UInt32}) AND Minute < toDateTime({to:UInt32}) AND Environment = {env:String}`, { params: { env, from: Math.floor(from / 1000), to: Math.floor(to / 1000) } });
    return { errors: row?.n ? (row.e / row.n) * 100 : 0, p95: row?.p95 ?? 0, requests: row?.n ?? 0, failed: row?.e ?? 0 };
  };
  const byRoute = (from: number, to: number) => query<RouteLatency>(`SELECT concat(Method, ' ', Route) AS route, sum(Requests) AS requests, quantilesTDigestMerge(0.5, 0.95, 0.99)(Quantiles)[2] AS p95 FROM req_1m WHERE Minute >= toDateTime({from:UInt32}) AND Minute < toDateTime({to:UInt32}) AND Environment = {env:String} AND Route != '' GROUP BY route HAVING requests >= {min:UInt32}`, { params: { env, min: MIN_REQUESTS, from: Math.floor(from / 1000), to: Math.floor(to / 1000) } });
  const rows = await Promise.all(
    versions.map(async (v) => {
      const hour = 3_600_000;
      const [before, after, routesBefore, routesAfter] = await Promise.all([measure(v.first - hour, v.first), measure(v.first, v.first + hour), byRoute(v.first - hour, v.first), byRoute(v.first + WARM_UP_MS, v.first + hour)]);
      const regressedIssues = readable().query<{ n: number }, [string]>("SELECT count(*) AS n FROM issues WHERE regressed_in = ?").get(v.version)?.n ?? 0;
      const { verdict, slower } = releaseVerdict({ ...before, routes: routesBefore }, { ...after, routes: routesAfter }, regressedIssues);
      return { ...v, before, after, verdict, slower, declaredBy: declared.get(v.version) ?? "Detected", regressedIssues };
    }),
  );
  return { running, rows };
}

/** CI declares a release with a deploy token. */
route("POST", "/api/deployments", "releases:write", async ({ request, actor }) => {
  const input = (await request.json()) as { service?: string; version?: string; environment?: string; project?: string; madeBy?: unknown };
  if (!input.version || !input.service) throw new HttpError(400, "A deployment needs a service and a version.");
  declareRelease({ service: input.service, version: input.version, environment: input.environment, project: input.project, madeBy: madeByOf(input.madeBy) }, actor);
  return { ok: true };
});
