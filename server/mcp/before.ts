import { ownNames } from "../lib/own-names.ts";

/**
 * What tools were called before, and which one does it now. Instructions of agents live for years in files nobody reads
 * again, so an old name is always answered with the new one.
 */
const list = (what: string) => `find with what "${what}"`;
const run = (name: string) => `run_tool with name "${name}"`;
const act = (name: string) => `run_action with name "${name}"`;
const open = (id: string) => `open with id "${id}"`;

/** The tools of version 1. */
export const V1: Record<string, string> = ownNames({
  get_context_pack: "now", list_alert_events: "now",
  list_issues: list("issues"), list_occurrences: `${open("issue:…")} and part "occurrences"`, get_issue: open("issue:…"), get_issue_activity: `${open("issue:…")} and part "activity"`,
  list_tasks: list("runs"), list_task_failures: `${list("runs")} and query "outcome=failed"`, list_held_tasks: run("switches.list"), get_task: open("run:…"), get_task_timeline: open("run:…"), explain_execution: open("run:…"),
  list_task_kinds: run("jobs.health"), get_task_health: run("jobs.health"), get_task_kind: open("job:…"), list_schedules: run("schedules.list"), list_workers: run("workers.list"),
  list_processes: list("flows"), list_process_instances: list("flows"), list_stuck_instances: `${list("flows")} and query "late"`, get_process: open("flow:…"), get_process_instance: open("flow:shipping/order_12"),
  search_logs: list("logs"), list_logs: list("logs"), get_event: open("log:…"), get_log_attributes: "describe", list_traces: list("traces"), get_trace: open("trace:…"), get_trace_logs: open("trace:…"), get_request: open("request:…"),
  list_endpoints: list("routes"), get_endpoint_stats: open("route:GET /orders"), list_slow_operations: `${list("traces")} and sort "slowest"`, list_db_queries: run("statements.list"), get_db_query_detail: open("statement:…"),
  list_external_calls: list("calls"), get_external_call_detail: open("call:…"), list_providers: list("calls"), get_provider: open("provider:…"),
  list_users: list("people"), get_user_activity: open("person:…"), list_accounts: list("accounts"), get_account: open("account:…"),
  list_deployments: list("releases"), get_deployment: open("release:…"), get_release_verdict: open("release:…"),
  list_metrics: run("metrics.list"), get_metric: run("metrics.read"), get_metric_attributes: run("metrics.read"), list_services: run("services.list"), get_service_map: run("services.map"), setup_service: run("services.connect"),
  list_instances: run("machines.health"), get_host_pressure: run("moment.read"), what_ran_here: run("moment.read"), list_emails: run("emails.summary"), list_ai_usage: run("ai.usage"), get_switch_history: run("switches.history"),
  list_alerts: run("alerts.list"), get_alert: open("alert:…"), preview_alert: run("alerts.preview"), export_alert_as_code: run("alerts.code"), list_notification_channels: run("channels.list"),
  list_slos: `${run("alerts.list")} and kind "kept"`, get_slo: `${run("alerts.list")} and kind "kept"`, list_rules: `${run("alerts.list")} and kind "request"`, list_rule_violations: `${run("alerts.list")} and kind "request"`, list_monitors: `${run("alerts.list")} and kind "address"`, list_outages: `${run("alerts.list")} and kind "address"`,
  list_dashboards: run("dashboards.list"), get_dashboard: run("dashboards.read"), get_status_page: run("status_page.read"), list_extensions: run("definitions.list"), get_extension_errors: run("definitions.list"), list_environments: "whoami, with run_tool",
  run_readonly_sql: "sql", run_query: "sql", list_tables: "describe", get_table_structure: "describe", read_table: 'sql with source "app"',
  update_issue: act("issues.update"), resolve_issue: act("issues.update"), add_issue_comment: act("issues.update"), mute_issues: act("issues.mute"), unmute_issues: act("issues.unmute"), create_linear_issue: act("issues.ticket"),
  requeue_task: act("jobs.requeue"), bulk_task_action: act("jobs.requeue"), run_task_now: act("jobs.run"), run_now: act("jobs.run"), run_task: act("jobs.run"), cancel_task: act("jobs.cancel"), ignore_task: act("jobs.ignore"),
  create_alert: act("alerts.create"), update_alert: act("alerts.update"), pause_alert: act("alerts.pause"), resume_alert: act("alerts.resume"), delete_alert: act("alerts.delete"),
  create_production_rule: act("alerts.create"), create_monitor: act("alerts.create"), delete_monitor: act("alerts.delete"),
  create_dashboard: act("dashboards.draft"), update_dashboard: act("dashboards.draft"), add_widget: act("dashboards.draft"), update_widget: act("dashboards.draft"), remove_widget: act("dashboards.draft"), delete_dashboard: act("dashboards.delete"),
  declare_deployment: act("releases.declare"), declare_incident: act("incidents.declare"), post_status_update: act("incidents.update"),
});

/** Names that only changed their word: the same tool runs. */
export const RENAMED: Record<string, string> = ownNames(Object.fromEntries(["update", "mute", "unmute", "ticket", "merge", "split", "makeup"].map((does) => [`problems.${does}`, `issues.${does}`])));
/** What find lists. */
export const LISTED: Record<string, string> = ownNames({ problems: "issues", processes: "flows" });
/** The parts of what open gives. */
export const PARTS: Record<string, string> = ownNames({ attempts: "tries" });
