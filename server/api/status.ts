import { can } from "../access/can.ts";
import { allow } from "../access/door.ts";
import { readingOf } from "../access/reading.ts";
import { DEFAULT_PROJECT, projectNamed } from "../access/store.ts";
import { type Doer } from "../access/types.ts";
import { config } from "../config.ts";
import { registry } from "../extensions/index.ts";
import { statusKey, type AlertRule } from "../../sdk/v1.ts";
import { definitionsOf } from "../definitions/store.ts";
import { audit, changed } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { authDb } from "../state/auth-db.ts";
import { projectSetting, saveProjectSetting } from "../state/project-settings.ts";
import { forProject } from "../state/projects.ts";
import { readable } from "../state/readable.ts";
import { goodOf, type Monitor } from "../state/addresses.ts";
import { subjectOf } from "./alerts.ts";
import { signedIn } from "./caller.ts";
import { HttpError, type Actor } from "./http.ts";
import { projectHere, toChange, toCreate } from "./place.ts";
import { uptime } from "./uptime.ts";

/**
 * The public status page. Monitors say what is down on their own; people add what happened, in
 * words, as incidents with updates (Investigating, Identified, Monitoring, Resolved). Visitors see
 * names, states and those words, never a URL, an error text or a timing.
 */
export type Impact = "minor" | "major" | "critical" | "maintenance";
export type UpdateState = "investigating" | "identified" | "monitoring" | "resolved" | "scheduled";
export type Overall = "operational" | "degraded" | "partial" | "major" | "maintenance";

const DAY = 86_400_000;
const RANK: Record<Overall, number> = { operational: 0, maintenance: 1, degraded: 2, partial: 3, major: 4 };
const FROM_IMPACT: Record<Impact, Overall> = { minor: "degraded", major: "partial", critical: "major", maintenance: "maintenance" };
const worst = (states: Overall[]) => states.reduce<Overall>((a, b) => (RANK[b] > RANK[a] ? b : a), "operational");

type IncidentRow = { id: number; project_id: string; title: string; impact: Impact; monitors: string; started: number; resolved: number | null; outage_id: number | null };
type UpdateRow = { id: number; incident_id: number; state: UpdateState; message: string; at: number; author: string | null };

/** Whose page this is. Definitions in code and a request that names no project are about the first one. */
const pageProject = () => projectHere() ?? DEFAULT_PROJECT;

/** One line on the page. `key` is where its state comes from: an address that is checked, an alert, or nothing ("part:…"), and then only people say how it is. */
export type StatusComponent = { key: string; name: string; group?: string };
export type StatusConfig = {
  title: string;
  description: string;
  /** null until someone picks: then every running monitor shows, under its own name. */
  components: StatusComponent[] | null;
  show: { active: boolean; history: boolean; uptime: boolean; past: boolean };
  days: 30 | 60 | 90;
};

/** How a part of the page is wrong, in one word a visitor understands. */
export type Trouble = "late" | "slow" | "failing" | "disturbed" | "down" | "maintenance";
const FROM_WORDS: Record<Impact, Trouble> = { minor: "slow", major: "disturbed", critical: "down", maintenance: "maintenance" };
function troubleOf(rule: string): Trouble {
  const { when } = JSON.parse(rule) as AlertRule;
  switch (when.source) {
    case "oldest-due":
    case "absence":
    case "late":
      return "late";
    case "route-p95":
      return "slow";
    case "task-failure-rate":
    case "request-error-rate":
    case "new-error":
      return "failing";
    case "address":
      return "down";
    case "metric":
      return when.attributes?.["task.kind"] ? "late" : "disturbed";
    default:
      return "disturbed";
  }
}

const DEFAULTS: StatusConfig = { title: "", description: "", components: null, show: { active: true, history: true, uptime: false, past: true }, days: 90 };

/** A page set in definitions wins over the app: it is reviewed and deployed like code. */
export function codeStatusPage(): { config: StatusConfig; file: string; public?: boolean; extra: number } | null {
  const project = pageProject();
  const applied = definitionsOf(project).manifest.project?.status;
  if (applied) {
    // An id names one alert on the whole server.
    const idOf = (id: string) => (project === DEFAULT_PROJECT ? id : `${project}:${id}`);
    const components = applied.show.map(({ name, from }) => ({ key: "monitor" in from ? `alert:${idOf(from.monitor)}` : `monitor:${idOf(from.probe)}`, name }));
    return { config: { ...DEFAULTS, title: applied.title, components }, file: "the definitions of this project", public: applied.public, extra: 0 };
  }
  const found = registry.statusPages.at(-1);
  if (!found) return null;
  const config: StatusConfig = {
    title: found.title ?? "",
    description: found.description ?? "",
    components: found.components.map((c) => ({ key: statusKey(c.from), name: c.name, ...(c.group ? { group: c.group } : {}) })),
    show: { ...DEFAULTS.show, ...found.show },
    days: found.days ?? 90,
  };
  return { config, file: found.file, public: found.public, extra: registry.statusPages.length - 1 };
}

export function statusConfig(): StatusConfig {
  const code = codeStatusPage();
  if (code) return code.config;
  let saved: Partial<StatusConfig> = {};
  try {
    saved = JSON.parse(projectSetting(pageProject(), "status_config") ?? "{}");
  } catch {}
  return { ...DEFAULTS, ...saved, show: { ...DEFAULTS.show, ...saved.show } };
}

export const statusInfo = () => {
  const c = statusConfig();
  const code = codeStatusPage();
  return { title: c.title || (config.appName === "your app" ? "Status" : `${config.appName} status`), description: c.description, isPublic: code?.public ?? projectSetting(pageProject(), "status_page") === "public" };
};

/** Old incidents name monitors by id alone. */
const keyOf = (ref: string) => (ref.includes(":") ? ref : `monitor:${ref}`);

function incidents(sinceMs: number) {
  const rows = readable().query<IncidentRow, [number]>("SELECT * FROM status_incidents WHERE resolved IS NULL OR started >= ? ORDER BY started DESC").all(sinceMs);
  const updates = readable().query<UpdateRow, [number]>("SELECT * FROM status_updates WHERE incident_id IN (SELECT id FROM status_incidents WHERE resolved IS NULL OR started >= ?) ORDER BY at DESC").all(sinceMs);
  return rows.map((row) => ({ ...row, keys: (JSON.parse(row.monitors) as string[]).map(keyOf), updates: updates.filter((u) => u.incident_id === row.id) }));
}

type AlertRow = { id: string; name: string; state: string; paused: number; rule: string; value: number | null; last_checked: number | null; unchecked_since: number | null };

/** Three rounds without an answer: whoever asks has stopped, so nobody knows how it is. */
const isFresh = (monitor: Monitor, now: number) => now - (monitor.last_checked ?? 0) < Math.max(5, 3 * (goodOf(monitor).every ?? 1)) * 60_000;

/** Everything that could go on the page, for the editor: monitors and alerts, by key. */
export function statusSources() {
  const { rows } = uptime();
  const alerts = readable().query<AlertRow, []>("SELECT id, name, state, paused, rule, value FROM alerts WHERE json_extract(rule, '$.when.source') != 'address' ORDER BY name").all();
  return [
    ...rows.map((m) => ({ key: `monitor:${m.id}`, kind: "monitor" as const, name: m.name, detail: m.running ? (m.state === "down" ? "Down now" : "Checked every minute") : m.paused ? "Paused" : "Runs on the server only" })),
    ...alerts.map((a) => ({ key: `alert:${a.id}`, kind: "alert" as const, name: a.name, detail: a.paused ? "Paused" : a.state === "firing" ? "Firing now" : "Alert" })),
  ];
}

/** Everything the page shows, worked out once, for the page, the editor preview and MCP. */
export function statusModel(override?: StatusConfig) {
  const cfg = override ?? statusConfig();
  const { rows, outages } = uptime();
  const now = Date.now();
  const since = now - cfg.days * DAY;
  const firstDay = Math.floor(now / DAY) - cfg.days + 1;
  const monitorsById = new Map(rows.map((m) => [m.id, m]));
  const alerts = new Map(readable().query<AlertRow, []>("SELECT id, name, state, paused, rule, value, last_checked, unchecked_since FROM alerts").all().map((a) => [a.id, a]));
  const chosen: StatusComponent[] = cfg.components ?? rows.filter((m) => m.running || m.paused).map((m) => ({ key: `monitor:${m.id}`, name: m.name }));
  const components = chosen.filter((c) => {
    const [kind, id] = c.key.split(/:(.*)/s) as [string, string];
    return kind === "monitor" ? monitorsById.has(id) : kind === "alert" ? alerts.has(id) : kind === "part";
  });
  const nameOf = new Map(components.map((c) => [c.key, c.name]));
  const written = incidents(since).map((i) => ({ ...i, keys: i.keys.filter((k) => nameOf.has(k)) }));
  const explained = new Set(written.map((i) => i.outage_id).filter((id): id is number => id !== null));
  const activeWritten = written.filter((i) => i.resolved === null);

  const toIncident = (i: (typeof written)[number]) => ({
    id: `i${i.id}`,
    detected: false,
    title: i.title,
    impact: i.impact,
    state: i.updates[0]?.state ?? (i.resolved ? "resolved" : "investigating"),
    started: i.started,
    resolved: i.resolved,
    components: i.keys.map((k) => nameOf.get(k)!),
    updates: i.updates.map((u) => ({ state: u.state, message: u.message, at: u.at })),
  });
  /** What nobody has written about yet still shows: the page never claims all is well while a check fails. */
  const monitorOutages = outages
    .filter((o) => !explained.has(o.id) && o.started >= since && nameOf.has(`monitor:${o.monitor_id}`))
    .map((o) => ({ id: `o${o.id}`, key: `monitor:${o.monitor_id}`, started: o.started, ended: o.ended }));
  const alertSpells = readable()
    .query<{ id: number; alert_id: string; started: number; ended: number | null }, [number]>("SELECT id, alert_id, started, ended FROM incidents WHERE started >= ? OR ended IS NULL")
    .all(since)
    .filter((a) => nameOf.has(`alert:${a.alert_id}`))
    .map((a) => ({ id: `a${a.id}`, key: `alert:${a.alert_id}`, started: a.started, ended: a.ended }));
  const detected = [...monitorOutages, ...alertSpells]
    // A written incident covering the same component at the same time already tells the story.
    .filter((d) => !written.some((w) => w.keys.includes(d.key) && w.started <= (d.ended ?? now) && (w.resolved ?? now) >= d.started))
    .map((d) => ({
      id: d.id,
      detected: true,
      title: d.key.startsWith("alert:") ? `${nameOf.get(d.key)} degraded` : `${nameOf.get(d.key)} stopped answering`,
      impact: (d.key.startsWith("alert:") ? "minor" : "major") as Impact,
      state: (d.ended ? "resolved" : "investigating") as UpdateState,
      started: d.started,
      resolved: d.ended,
      components: [nameOf.get(d.key)!],
      updates: [] as { state: UpdateState; message: string; at: number }[],
    }));
  const all = [...written.map(toIncident), ...detected].sort((a, b) => b.started - a.started);

  const days = (c: StatusComponent) => {
    const [kind, id] = c.key.split(/:(.*)/s) as [string, string];
    const list = Array.from({ length: cfg.days }, (_, index) => {
      const at = (firstDay + index) * DAY;
      let share: number | null = null;
      if (kind === "part") share = null;
      else if (kind === "monitor") share = monitorsById.get(id)!.days.find((d) => d.at === at)?.share ?? null;
      else {
        // An alert has no checks of its own: the share of the day it was not firing.
        const firing = alertSpells.filter((s) => s.key === c.key).reduce((sum, s) => sum + Math.max(0, Math.min(s.ended ?? now, at + DAY, now) - Math.max(s.started, at)), 0);
        share = at > now ? null : 100 - (firing / Math.min(DAY, now - at)) * 100;
      }
      const titles = all.filter((i) => i.components.includes(c.name) && i.started < at + DAY && (i.resolved ?? now) >= at).map((i) => i.title);
      return { at, share, incidents: titles };
    });
    return list;
  };
  /** What is measured speaks first, what people wrote adds to it. */
  const stateOf = (c: StatusComponent): { state: Overall; trouble: Trouble | null; checked: boolean } => {
    const [kind, id] = c.key.split(/:(.*)/s) as [string, string];
    const monitor = kind === "monitor" ? monitorsById.get(id) : undefined;
    const alert = kind === "alert" ? alerts.get(id) : undefined;
    const own: Trouble | null = monitor?.state === "down" && !monitor.paused ? "down" : alert?.state === "firing" && !alert.paused ? troubleOf(alert.rule) : null;
    const said = activeWritten.filter((i) => i.keys.includes(c.key)).toSorted((a, b) => RANK[FROM_IMPACT[b.impact]] - RANK[FROM_IMPACT[a.impact]])[0];
    return {
      state: worst([own === "down" ? "major" : own ? "degraded" : "operational", ...(said ? [FROM_IMPACT[said.impact]] : [])]),
      trouble: said?.impact === "maintenance" ? "maintenance" : (own ?? (said ? FROM_WORDS[said.impact] : null)),
      checked: monitor ? !monitor.paused && isFresh(monitor, now) : alert ? !alert.paused && alert.last_checked !== null && alert.unchecked_since === null : false,
    };
  };
  const shown = components.map((c) => {
    const history = days(c);
    const measured = history.filter((d) => d.share !== null);
    return { key: c.key, name: c.name, group: c.group ?? "", ...stateOf(c), uptime: measured.length ? measured.reduce((sum, d) => sum + d.share!, 0) / measured.length : null, days: history };
  });
  const active = all.filter((i) => i.resolved === null);
  return {
    ...statusInfo(),
    ...(override ? { title: override.title || statusInfo().title, description: override.description } : {}),
    show: cfg.show,
    daysShown: cfg.days,
    overall: worst([...shown.map((m) => m.state), ...active.map((i) => FROM_IMPACT[i.impact])]),
    components: shown,
    active,
    past: all.filter((i) => i.resolved !== null).slice(0, 30),
  };
}

/** An id of an alert or an address is a name people gave it for themselves. A visitor's page only tells one part from another, by its place. */
function withoutIds({ components, active, past, ...model }: StatusModel): StatusModel {
  const placed = <T extends { id: string }>(all: readonly T[], as: string) => all.map((one, i) => ({ ...one, id: `${as}${i + 1}` }));
  return { ...model, components: components.map((one, i) => ({ ...one, key: `part${i + 1}` })), active: placed(active, "now"), past: placed(past, "before") };
}

/** The page as anyone may ask for it. A private one is only for people who can open the project. */
export function statusPage(visitor: (Doer & { twoFactorBy?: number | null }) | null, named: string = DEFAULT_PROJECT) {
  const project = projectNamed(authDb, named);
  const person = signedIn(visitor);
  const mayOpen = project && !project.archived && person && readingOf(person.access, project) !== "nothing";
  return forProject(project?.id ?? named, () => {
    if (!project || project.archived || !(mayOpen || statusInfo().isPublic)) throw new HttpError(404, "This status page is private.");
    return withoutIds(statusModel());
  });
}

/** The editor: what is set, and everything that could be added. */
export const statusEditor = () => {
  const code = codeStatusPage();
  const config = statusConfig();
  // Until someone picks, the page shows every running monitor: the editor starts from exactly that.
  const components: StatusComponent[] = config.components ?? statusModel().components.map((c) => ({ key: c.key, name: c.name }));
  return { config: { ...config, components }, sources: statusSources(), isPublic: statusInfo().isPublic, code: code ? { file: code.file, decidesPublic: code.public !== undefined, ignored: code.extra } : null };
};

const measuredBy = ({ rule: text, value }: AlertRow) => {
  const rule = JSON.parse(text) as AlertRule;
  const { kind, measure } = subjectOf(rule.when);
  return { kind, measure, value, unit: rule.unit ?? "" };
};
type Untold = { key: string; name: string; trouble: Trouble; /** How it was announced the last time. */ last: string | null; since: number; outage: number | null; error: string | null; fired: number | null; alert: ReturnType<typeof measuredBy> | null };
const OFFERED = 6;
type AlertSpell = { id: number; alert_id: string; started: number };
/** The page of the people who keep it: what customers see, what is wrong and untold, what they were told. */
export function statusDesk({ access }: Pick<Doer, "access">, now = Date.now()) {
  const { config: page, sources, isPublic, code } = statusEditor();
  const model = statusModel();
  const open = incidents(now).filter(({ resolved }) => resolved === null);
  const nameOf = new Map(model.components.map(({ key, name }) => [key, name]));
  const told = open.map(({ id, title, started, keys, updates }) => ({ id, title, started, parts: keys.flatMap((key) => nameOf.get(key) ?? []), updates: updates.map(({ at, author, message }) => ({ at, author, message })), state: updates[0]?.state ?? ("investigating" as UpdateState) }));
  const said = new Set(open.flatMap(({ keys }) => keys));
  const untold = model.components.flatMap(({ key, name, trouble }): Untold[] => {
    if (!trouble || said.has(key)) return [];
    const [kind, id] = key.split(/:(.*)/s) as [string, string];
    const shared = { key, name, trouble, last: lastWords(key) };
    if (kind === "monitor") {
      const outage = readable().query<{ id: number; started: number; error: string | null }, [string]>("SELECT id, started, error FROM monitor_outages WHERE monitor_id = ? AND ended IS NULL").get(id);
      return outage ? [{ ...shared, since: outage.started, outage: outage.id, error: outage.error, fired: null, alert: null }] : [];
    }
    const fired = readable().query<AlertSpell, [string]>("SELECT id, alert_id, started FROM incidents WHERE alert_id = ? AND ended IS NULL ORDER BY started DESC").get(id);
    const alert = readable().query<AlertRow, [string]>("SELECT id, name, state, paused, rule, value FROM alerts WHERE id = ?").get(id);
    return fired && alert ? [{ ...shared, since: fired.started, outage: null, error: null, fired: fired.id, alert: measuredBy(alert) }] : [];
  });
  const project = pageProject();
  const components = page.components ?? [];
  // With no part yet, the first ones that something looks at already, as they would be.
  const offered = components.length ? [] : statusModel({ ...page, components: sources.slice(0, OFFERED).map(({ key, name }) => ({ key, name })) }).components;
  return { page: { ...page, components }, offered, sources, isPublic, code, model, told, untold, now, may: { set: !code && can(access, "status-page:manage", { project }), write: can(access, "incidents:write", { project }) }, path: project === DEFAULT_PROJECT ? "/status" : `/status?project=${encodeURIComponent(project)}` };
}
export type StatusDesk = ReturnType<typeof statusDesk>;
export type StatusModel = ReturnType<typeof statusModel>;

/** How it was announced the last time: the next message starts from it. */
const lastWords = (key: string) =>
  readable().query<{ message: string }, [string]>("SELECT (SELECT message FROM status_updates WHERE incident_id = i.id ORDER BY at LIMIT 1) AS message FROM status_incidents i WHERE i.resolved IS NOT NULL AND i.impact != 'maintenance' AND EXISTS (SELECT 1 FROM json_each(i.monitors) WHERE value = ?) ORDER BY i.started DESC LIMIT 1").get(key)?.message ?? null;

/** The page is not a row of its own: it is the project's. */
function manageablePage(actor: Actor) {
  const project = pageProject();
  allow(actor.access, "status-page:manage", { project });
  return project;
}

export function setStatusPage(input: { public: boolean }, actor: Actor) {
  const code = codeStatusPage();
  if (code?.public !== undefined) throw new HttpError(409, `Whether the page is public is set in ${code!.file}.`);
  const project = manageablePage(actor);
  const before = statusInfo().isPublic;
  saveProjectSetting(project, "status_page", input.public ? "public" : "private");
  audit(actor, input.public ? "Made the status page public" : "Made the status page private", { target: { type: "status page" }, permission: "status-page:manage", at: { project }, changes: changed({ public: before }, { public: input.public }) });
  return { ok: true };
}

export function saveStatusConfig(input: StatusConfig, actor: Actor) {
  const code = codeStatusPage();
  if (code) throw new HttpError(409, `The status page is defined in ${code.file}. Change it there.`);
  const clean: StatusConfig = {
    title: input.title.trim().slice(0, 80),
    description: input.description.trim().slice(0, 280),
    components: input.components ? input.components.slice(0, 50).map((c) => ({ key: c.key, name: c.name.trim().slice(0, 60) || "Unnamed", ...(c.group?.trim() ? { group: c.group.trim().slice(0, 40) } : {}) })) : null,
    show: input.show,
    days: ([30, 60, 90] as const).includes(input.days) ? input.days : 90,
  };
  const project = manageablePage(actor);
  const before = statusConfig();
  saveProjectSetting(project, "status_config", JSON.stringify(clean));
  audit(actor, "Changed the status page", { target: { type: "status page", name: clean.title }, permission: "status-page:manage", at: { project }, changes: changed(before, clean) });
  return clean;
}

const IMPACTS = ["minor", "major", "critical", "maintenance"] as const;
const STATES = ["investigating", "identified", "monitoring", "resolved", "scheduled"] as const;

export function declareIncident(input: { title: string; impact: Impact; monitors: string[]; state: UpdateState; message: string; outageId?: number; /** It began when this alert fired, not when someone wrote about it. */ firedId?: number }, actor: Actor) {
  const title = input.title.trim();
  const message = input.message.trim();
  if (!title) throw new HttpError(400, "Say what is happening, in a few words.");
  if (!message) throw new HttpError(400, "Write a first update. Visitors read it.");
  if (!IMPACTS.includes(input.impact) || !STATES.includes(input.state)) throw new HttpError(400, "Unknown impact or state.");
  const project = toCreate(actor, "incidents:write", "status_incidents");
  const now = Date.now();
  const started = input.outageId ? (readable().query<{ started: number }, [number]>("SELECT started FROM monitor_outages WHERE id = ?").get(input.outageId)?.started ?? now) : input.firedId ? (readable().query<{ started: number }, [number]>("SELECT started FROM incidents WHERE id = ?").get(input.firedId)?.started ?? now) : now;
  const { id } = db.query<{ id: number }, [string, string, string, string, number, number | null, number | null]>("INSERT INTO status_incidents (project_id, title, impact, monitors, started, resolved, outage_id) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING id").get(project, title, input.impact, JSON.stringify(input.monitors), started, input.state === "resolved" ? now : null, input.outageId ?? null)!;
  db.query("INSERT INTO status_updates (incident_id, state, message, at, author) VALUES (?, ?, ?, ?, ?)").run(id, input.state, message, now, actor.name);
  audit(actor, "Declared an incident", { target: { type: "incident", id, name: title }, permission: "incidents:write", at: { project } });
  return { id };
}

export function postStatusUpdate(input: { incidentId: number; state: UpdateState; message: string }, actor: Actor) {
  const incident = toChange<IncidentRow>(actor, "incidents:write", "status_incidents", input.incidentId);
  if (incident.resolved) throw new HttpError(409, "This incident is resolved. Declare a new one if it came back.");
  if (!input.message.trim()) throw new HttpError(400, "Write what changed. Visitors read it.");
  if (!STATES.includes(input.state)) throw new HttpError(400, "Unknown state.");
  const now = Date.now();
  db.query("INSERT INTO status_updates (incident_id, state, message, at, author) VALUES (?, ?, ?, ?, ?)").run(incident.id, input.state, input.message.trim(), now, actor.name);
  if (input.state === "resolved") db.query("UPDATE status_incidents SET resolved = ? WHERE id = ?").run(now, incident.id);
  audit(actor, input.state === "resolved" ? "Resolved an incident" : "Posted a status update", { target: { type: "incident", id: incident.id, name: incident.title }, permission: "incidents:write", at: { project: incident.project_id } });
  return { ok: true };
}
