import { type Database } from "bun:sqlite";
import { nowReading, type Reading } from "../access/reading.ts";
import { config } from "../config.ts";
import { db } from "./db.ts";
import { openDatabase } from "./open.ts";

type Limit = { project: string; environments: ReadonlySet<string> | null };
/** Which rows of a table may be read. "0" is none of them. */
type Rule = (limit: Limit) => string;

const quote = (text: string) => `'${text.replaceAll("'", "''")}'`;
const ofProject: Rule = ({ project }) => `project_id = ${quote(project)}`;
const ofEnvironment: Rule = (limit) => (limit.environments ? `${ofProject(limit)} AND environment IN (${[...limit.environments].map(quote).join(", ")})` : ofProject(limit));
/** Alerts watch one environment and their rows do not say it. */
const ofAlerts: Rule = (limit) => ((limit.environments?.has(config.alertEnvironment) ?? true) ? ofProject(limit) : "0");
/** One without an environment is about all of them. */
const ofMarkers: Rule = (limit) => (limit.environments ? `${ofProject(limit)} AND (environment IS NULL OR environment IN (${[...limit.environments].map(quote).join(", ")}))` : ofProject(limit));
const hangingFrom =
  (table: string, link: string, key = "id"): Rule =>
  () => `${link} IN (SELECT ${key} FROM temp.${table})`;
const RULES: Record<string, Rule> = {
  issues: ofEnvironment,
  issue_activity: hangingFrom("issues", "fingerprint", "fingerprint"),
  issue_parts: ofEnvironment,
  issue_splits: ofEnvironment,
  deployments: ofEnvironment,
  alerts: ofAlerts,
  incidents: hangingFrom("alerts", "alert_id"),
  incident_activity: hangingFrom("incidents", "incident_id"),
  channels: ofProject,
  channel_message: ofProject,
  dashboards: ofProject,
  dashboard_version: ofProject,
  dashboard_draft: ofProject,
  made_metric: ofProject,
  saved_views: ofProject,
  production_rules: ofProject,
  mute_rules: ofProject,
  bulk_actions: ofProject,
  monitors: ofProject,
  monitor_checks: hangingFrom("monitors", "monitor_id"),
  monitor_outages: hangingFrom("monitors", "monitor_id"),
  status_incidents: ofProject,
  status_updates: hangingFrom("status_incidents", "incident_id"),
  verdicts: ofEnvironment,
  happening: ofEnvironment,
  trigger_look: hangingFrom("happening", "happening_id"),
  triggers: ofProject,
  agent_session: ofEnvironment,
  agent_report: hangingFrom("agent_session", "session_id"),
  definitions: ofProject,
  told: ofProject,
  told_around: ofProject,
  thing_words: ofProject,
  thing_values: ofProject,
  things_version: ofProject,
  markers: ofMarkers,
  heartbeats: ofEnvironment,
  heartbeat_runs: hangingFrom("heartbeats", "heartbeat_id"),
  outbox: ofAlerts,
  queue_stands: ofEnvironment,
  snapshots: ofEnvironment,
  github_project: ofProject,
  github_release: ofProject,
  github_pull: ofProject,
  github_comment: ofProject,
  github_fix: ofProject,
};
export const LIMITED_TABLES = Object.keys(RULES);

function openFor(what: Exclude<Reading, "everything">) {
  const limited = openDatabase(db.filename);
  for (const [table, rule] of Object.entries(RULES)) limited.exec(`CREATE TEMP VIEW ${table} AS SELECT * FROM main.${table} WHERE ${what === "nothing" ? 0 : rule({ project: what.project.id, environments: what.environments })}`);
  limited.exec("PRAGMA query_only = ON");
  return limited;
}

const MOST_OPEN = 50;
const open = new Map<string, Database>();

/**
 * Vigie's own tables, as whoever is reading may see them. On this connection each table's name shows only their rows, so
 * a query that forgets the project cannot show another one's. It only reads: writes go to `db`.
 */
export function readable(): Database {
  const what = nowReading();
  if (what === "everything") return db;
  const key = what === "nothing" ? what : JSON.stringify([what.project.id, what.environments && [...what.environments].sort()]);
  const limited = open.get(key) ?? openFor(what);
  open.delete(key);
  open.set(key, limited);
  if (open.size > MOST_OPEN) {
    const [longestUnused, connection] = open.entries().next().value!;
    open.delete(longestUnused);
    connection.close();
  }
  return limited;
}
