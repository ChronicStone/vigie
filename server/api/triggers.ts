import { shortRelease } from "../lib/short-release.ts";
import type { AlertRule } from "../../sdk/v1.ts";
import { allowedIn } from "../access/agents.ts";
import { allow, visit } from "../access/door.ts";
import { can } from "../access/can.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { config } from "../config.ts";
import { byDay } from "../lib/by-day.ts";
import { checkAddress, mayUsePrivateAddress } from "../lib/checked-url.ts";
import { openChannel, sealChannel } from "../lib/seal.ts";
import { approvalsOver, approvalsWaiting } from "../state/approvals.ts";
import { audit } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { db } from "../state/db.ts";
import { unreached } from "../sending.ts";
import { issueOf } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";
import { customersHit } from "../triggers/customers.ts";
import { agentIn, agentsOf, type AgentKind, isAgent, type Limits, type Only, type Rights, type Trigger, triggersOf } from "../triggers/model.ts";
import { t3Text } from "../triggers/paste.ts";
import { type Happened, isAbout, isOfAnyPage } from "../triggers/react.ts";
import { busyWith, endSession, heldBy, LOCAL, newKey, openSession, type Result, resultOf, type Session, session, SILENT, standsAt } from "../triggers/sessions.ts";
import { eventOf, promptFor, startDue, testEvent } from "../triggers/start.ts";
import { subjectOf } from "./alerts.ts";
import { channelsPage, tellWith } from "./channels-page.ts";
import { type Actor, HttpError } from "./http.ts";
import { titleOf } from "./issues.ts";
import { projectHere, toChange } from "./place.ts";

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const DAYS = 30;
const here = () => projectHere() ?? DEFAULT_PROJECT;

type IssueName = { fingerprint: string; name: string; message: string; service: string; status: string };
const issuesNamed = () => new Map(readable().query<IssueName, []>("SELECT fingerprint, name, message, service, status FROM issues").all().map((issue) => [issue.fingerprint, issue]));
const alertsNamed = () => new Map(readable().query<{ id: string; name: string; rule: string }, []>("SELECT id, name, rule FROM alerts").all().map((alert) => [alert.id, alert]));
type Names = { issues: ReturnType<typeof issuesNamed>; alerts: ReturnType<typeof alertsNamed> };

const aboutName = (one: Pick<Session, "about_kind" | "about">, { issues, alerts }: Names) => {
  if (one.about_kind === "test") return "Test";
  if (one.about_kind === "alert") return alerts.get(one.about)?.name ?? one.about;
  const issue = issues.get(issueOf(one.about));
  return issue ? titleOf(issue) : one.about;
};

export type { Result };
export type SessionRow = { id: string; about: { kind: Session["about_kind"]; id: string; title: string }; result: Result; trigger: string | null; /** The trigger itself: two may have one name. */ by: string | null; agent: string; took: number | null; at: number };
const rowOf = (one: Session, names: Names, triggers: readonly Trigger[], now: number): SessionRow => {
  const began = one.heard_at ?? one.sent_at;
  return {
    id: one.id, about: { kind: one.about_kind, id: one.about_kind === "issue" ? issueOf(one.about) : one.about, title: aboutName(one, names) },
    result: resultOf(one, names.issues.get(issueOf(one.about))?.status === "resolved", now), trigger: triggers.find(({ id }) => id === one.trigger_id)?.name ?? null, by: one.trigger_id, agent: one.agent,
    took: began && one.heard_at ? (one.ended_at ?? (standsAt(one, now).word === "Working" ? now : (one.last_at ?? now))) - began : null, at: one.created_at,
  };
};

export type TriggerRow = Trigger & { /** Where a trigger that is kept elsewhere is changed. */ at: string | null; agent: { name: string; kind: AgentKind; heard: boolean } | null; /** What it is about, in a few words. */ says: string; /** Those words are a name of the code. */ mono?: true; days: ("fix" | "done" | "bad" | null)[]; /** Of those it tells, the one that did not get the last message. */ lost: string | null };
function saysOnly({ only, when }: Pick<Trigger, "only" | "when">, { alerts }: Names): Pick<TriggerRow, "says" | "mono"> {
  if (only.alert !== undefined) {
    const alert = alerts.get(only.alert);
    if (!alert) return { says: only.alert };
    const { watches, mono } = subjectOf((JSON.parse(alert.rule) as AlertRule).when);
    return { says: watches, mono };
  }
  if (only.error) return { says: only.error, mono: true };
  const everything = when.startsWith("alert.") ? "All alerts" : "All services";
  return { says: [only.service ?? everything, only.over !== undefined && `${only.over} ${only.over === 1 ? "customer" : "customers"}`].filter(Boolean).join(", ") };
}

/** "Requeue 14 parcels.book jobs: they stopped on a limit" in its parts: the kind of job is shown as code. */
function spoken({ says, items = [] }: { says: string; items?: string[] }) {
  const [head = says, ...why] = says.split(": ");
  const kinds = new Set(items.map((item) => item.split(" ")[0]!));
  const [kind] = kinds;
  const isJobs = kinds.size === 1 && head.includes(` ${kind} `);
  return { says: isJobs ? head.replace(` ${kind} `, " ") : head, kind: isJobs ? kind! : null, why: why.join(": ") };
}

const SESSIONS = 200;
export function triggersPage(actor: Actor, now = Date.now()) {
  const project = here();
  const names = { issues: issuesNamed(), alerts: alertsNamed() };
  const triggers = triggersOf(project);
  const agents = agentsOf(project);
  const missed = unreached();
  const from = now - DAYS * DAY;
  const looks = readable().query<{ trigger_id: string; happening_id: number; at: number }, [number]>("SELECT trigger_id, happening_id, at FROM trigger_look WHERE held IS NULL AND at > ?").all(from);
  const sessions = readable().query<Session, [number]>("SELECT * FROM agent_session WHERE about_kind != 'test' ORDER BY created_at DESC LIMIT ?").all(SESSIONS);
  const { n: total } = readable().query<{ n: number }, []>("SELECT count(*) AS n FROM agent_session WHERE about_kind != 'test'").get()!;
  const dayOf = (at: number) => Math.min(DAYS - 1, Math.max(0, Math.floor((at - from) / DAY)));
  const days = (trigger: Trigger) => {
    const all: TriggerRow["days"] = Array.from({ length: DAYS }, () => null);
    const rank = { done: 1, fix: 2, bad: 3 };
    const mark = (at: number, what: keyof typeof rank) => { const day = dayOf(at); if (rank[what] > (all[day] ? rank[all[day]] : 0)) all[day] = what; };
    if (trigger.limits) for (const one of sessions.filter(({ trigger_id }) => trigger_id === trigger.id)) mark(one.created_at, standsAt(one, now).bad ? "bad" : one.state === "fix" ? "fix" : "done");
    else for (const { at } of looks.filter(({ trigger_id }) => trigger_id === trigger.id)) mark(at, "fix");
    return all;
  };
  return {
    waiting: approvalsWaiting(actor, now).filter((one) => one.session && one.place.project === project).map((one) => ({ id: one.id, ...spoken(one.change), by: one.agent.name, about: one.session && { id: issueOf(one.session.about), title: aboutName({ about_kind: "issue", about: one.session.about }, names) }, after: one.after && (one.session?.pull ? `Fix #${one.session.pull}` : "Its fix"), expires: one.expires })),
    triggers: triggers.map((trigger): TriggerRow => {
      const agent = agentIn(trigger, agents);
      return { ...trigger, agent: agent ? { name: agent.name, kind: agent.kind, heard: agent.heard_at !== null } : null, ...saysOnly(trigger, names), days: days(trigger), lost: missed.find(({ channel, alerts }) => trigger.tells?.includes(channel) && (!trigger.only.alert || alerts.includes(trigger.only.alert)))?.channel ?? null, at: trigger.only.alert && trigger.from !== "app" ? `/alerts/${encodeURIComponent(trigger.only.alert)}` : null };
    }),
    sessions: sessions.map((one) => rowOf(one, names, triggers, now)),
    total,
    agents: agents.length,
    mayChange: { people: mayDo(actor, "alerts:write"), agents: mayDo(actor, "project:manage") },
  };
}
const mayDo = (actor: Actor, permission: "alerts:write" | "project:manage") => can(actor.access, permission, { project: here(), ...(permission === "alerts:write" && { environment: config.alertEnvironment }) });

/** What a trigger can be made of here. */
export function triggerChoices() {
  const project = here();
  const { channels } = channelsPage();
  const place = authDb.query<{ label: string }, [string, string]>("SELECT label FROM environment WHERE project_id = ? AND key = ?").get(project, config.alertEnvironment);
  return {
    /** The one alerts watch: all an agent reads. */
    environment: place?.label ?? config.alertEnvironment,
    /** What the owner lets agents do here at most: a right beyond that would change nothing. */
    mayAsk: allowedIn(authDb, "")(project).includes("tasks:act"),
    services: readable().query<{ service: string }, []>("SELECT DISTINCT service FROM issues WHERE service != '' ORDER BY service").all().map(({ service }) => service),
    alerts: [...alertsNamed().values()].map(({ id, name }) => ({ id, name })).toSorted((a, b) => a.name.localeCompare(b.name)),
    channels: channels.map(({ name, kind }) => ({ name, kind })),
    agents: agentsOf(project).map(({ id, name, kind, heard_at, prompt }) => ({ id, name, kind, heard: heard_at !== null, prompt: prompt ?? promptFor(kind) })),
  };
}

export type Draft = { when: Trigger["when"]; only: Only; /** Null: it tells people, and has no limit. */ limits: Limits | null };
export type Past = { id: number; about: string; kind: string; title: string; at: number; /** Customers of an issue, minutes of an alert. */ size: number; /** Said by a page, and this trigger does not name its service: no agent starts over it. */ ofPage: boolean };
const MOST_PAST = 2000;
/** What happened in the last thirty days that a trigger could be about. Which of these it would start on is `heldInPast`, asked again while its limit moves. */
export async function triggerPast({ when, only }: Pick<Draft, "when" | "only">, now = Date.now()) {
  const names = { issues: issuesNamed(), alerts: alertsNamed() };
  const isAlert = when.startsWith("alert.");
  const rows = readable().query<Happened, [string, string, number, number]>("SELECT * FROM happening WHERE kind = ? AND environment = ? AND at > ? ORDER BY at DESC LIMIT ?").all(when, config.alertEnvironment, now - DAYS * DAY, MOST_PAST);
  const those = rows.map((row) => ({ ...row, about: isAlert ? row.about : issueOf(row.about) })).filter((row) => isAbout({ when, only }, row, names.issues.get(row.about) ?? null) && (isAlert ? names.alerts : names.issues).has(row.about));
  const sizes = isAlert ? minutesOf(those, now) : those.length ? await customersHit(those, now) : new Map<number, number>();
  const first = readable().query<{ at: number | null }, []>("SELECT min(at) AS at FROM happening").get()?.at ?? now;
  return {
    from: now - DAYS * DAY, to: now,
    /** Vigie writes these down since then: before, silence says nothing. */
    since: Math.max(first, now - DAYS * DAY),
    /** There were more than are looked at. */
    isCut: rows.length === MOST_PAST,
    events: those.map(({ id, about, kind, at, of_page }): Past => ({ id, about, kind, ofPage: isOfAnyPage({ of_page }, only), title: aboutName({ about_kind: isAlert ? "alert" : "issue", about }, names), at, size: sizes.get(id) ?? 0 })).toSorted((a, b) => a.at - b.at),
  };
}
function minutesOf(rows: readonly Happened[], now: number) {
  const incidents = Map.groupBy(readable().query<{ alert_id: string; started: number; ended: number | null }, []>("SELECT alert_id, started, ended FROM incidents").all(), ({ alert_id }) => alert_id);
  return new Map(rows.map(({ id, about, at }) => { const one = incidents.get(about)?.find(({ started, ended }) => started <= at && (ended ?? now) >= at); return [id, one ? Math.max(1, Math.round(((one.ended ?? now) - one.started) / MINUTE)) : 1]; }));
}

export type TriggerInput = Draft & { id?: string; name: string; tells: string[] | null; rights: Rights | null };
/** Someone who edits what starts an agent decides what runs on the code: that is for those who run the project. */
function mayKeep(actor: Actor, isForAgent: boolean) {
  const project = here();
  if (isForAgent) allow(actor.access, "project:manage", { project });
  else allow(actor.access, "alerts:write", { project, environment: config.alertEnvironment });
  return project;
}
const personOf = ({ access: { principal } }: Actor) => {
  if (principal.type === "person") return principal.userId;
  if (principal.type === "local") return LOCAL;
  throw new HttpError(403, "An agent acts for a person, so a person sets it up.");
};
const auditAs = (project: string, id: string, name: string, isForAgent: boolean) => ({ target: { type: "trigger", id, name }, permission: isForAgent ? ("project:manage" as const) : ("alerts:write" as const), at: { project } });

export function saveTrigger(input: TriggerInput, actor: Actor, now = Date.now()) {
  const project = here();
  const known = input.id ? triggersOf(project).find(({ id }) => id === input.id) : undefined;
  if (input.id && !known) throw new HttpError(404, "This trigger does not exist.");
  // What an alert tells is in the alert: changed here or there, it is the same thing.
  if (known?.from === "alert") return tellWith({ alert: known.only.alert!, channels: input.tells ?? channelsPage().channels.map(({ name }) => name) }, actor), { id: known.id };
  if (known && known.from !== "app" && known.from !== "usual") throw new HttpError(409, "This one is kept with its alert, or in code. Change it there.");
  const agent = agentIn(input, agentsOf(project));
  mayKeep(actor, Boolean(agent) || Boolean(known && agentIn(known, agentsOf(project))));
  if (agent && input.tells!.length > 1) throw new HttpError(400, "A trigger starts one agent. Make another one for the channels.");
  const { channels } = channelsPage();
  if (!agent && input.tells?.some((name) => !channels.some((channel) => channel.name === name))) throw new HttpError(400, "This channel does not exist any more.");
  const id = known?.id ?? crypto.randomUUID();
  const [limits, rights] = agent ? [JSON.stringify(input.limits ?? { aDay: 3 }), JSON.stringify(input.rights ?? { names: false, requeue: false, edit: false })] : [null, null];
  db.query(`INSERT INTO triggers (project_id, id, name, at_moment, only_if, tells, limits, rights, acts_for, is_on, since, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    ON CONFLICT(project_id, id) DO UPDATE SET name = excluded.name, at_moment = excluded.at_moment, only_if = excluded.only_if, tells = excluded.tells, limits = excluded.limits, rights = excluded.rights, acts_for = excluded.acts_for, is_on = 1, since = excluded.since`).run(
    project, id, input.name.trim(), input.when, JSON.stringify(input.only), input.tells && JSON.stringify(input.tells), limits, rights, agent ? personOf(actor) : null, now, actor.name, now,
  );
  audit(actor, known ? "Changed a trigger" : "Made a trigger", auditAs(project, id, input.name, Boolean(agent)));
  return { id };
}

export function turnTrigger({ id, on }: { id: string; on: boolean }, actor: Actor, now = Date.now()) {
  const project = here();
  const known = triggersOf(project).find((one) => one.id === id);
  if (!known) throw new HttpError(404, "This trigger does not exist.");
  if (known.from !== "app" && known.from !== "usual") throw new HttpError(409, "This one is kept with its alert, or in code. Change it there.");
  const agent = agentIn(known, agentsOf(project));
  mayKeep(actor, Boolean(agent));
  // The first change to what Vigie does by itself is what keeps it.
  db.query("INSERT OR IGNORE INTO triggers (project_id, id, name, at_moment, since, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(project, id, known.name, known.when, now, actor.name, now);
  // Whoever turns an agent on is who it acts for from then on.
  db.query("UPDATE triggers SET is_on = ?, since = CASE WHEN ? THEN ? ELSE since END, acts_for = CASE WHEN ? THEN ? ELSE acts_for END WHERE project_id = ? AND id = ?").run(on ? 1 : 0, on ? 1 : 0, now, agent && on ? 1 : 0, agent && on ? personOf(actor) : null, project, id);
  audit(actor, on ? "Turned a trigger on" : "Turned a trigger off", auditAs(project, id, known.name, Boolean(agent)));
  return { ok: true };
}
export function removeTrigger(id: string, actor: Actor) {
  const project = here();
  const known = triggersOf(project).find((one) => one.id === id);
  if (known?.from !== "app") throw new HttpError(404, "This trigger does not exist.");
  mayKeep(actor, Boolean(agentIn(known, agentsOf(project))));
  db.query("DELETE FROM triggers WHERE project_id = ? AND id = ?").run(project, id);
  audit(actor, "Removed a trigger", auditAs(project, id, known.name, known.limits !== null));
  return { ok: true };
}

// ── Agents ───────────────────────────────────────────────────────────────────────────────────────────────────────────

const mayRun = (actor: Actor) => { const project = visit(actor.access, "project:manage", projectHere()); allow(actor.access, "project:manage", { project }); return project; };
const newSecret = () => `whsec_${Buffer.from(crypto.getRandomValues(new Uint8Array(24))).toString("base64")}`;
const NAMES: Record<AgentKind, string> = { t3: "T3 Code", claude: "Claude Code", agent: "Agent" };
/** Made before it has an address: the other program needs the secrets to make one. They are shown once. */
export function addAgent({ kind, name = NAMES[kind] }: { kind: AgentKind; name?: string }, actor: Actor) {
  const project = mayRun(actor);
  personOf(actor);
  const taken = new Set(readable().query<{ name: string }, []>("SELECT name FROM channels").all().map((one) => one.name));
  const free = taken.has(name) ? `${name} ${Array.from({ length: 99 }, (_, i) => i + 2).find((n) => !taken.has(`${name} ${n}`))}` : name;
  const id = crypto.randomUUID();
  const key = newKey();
  // Claude Code makes its own token.
  const secret = kind === "claude" ? null : newSecret();
  db.query("INSERT INTO channels (id, project_id, kind, name, target, secret, is_default, key_hash) VALUES (?, ?, ?, ?, ?, ?, 0, ?)").run(id, project, kind, free, sealChannel(""), secret && sealChannel(secret), key.hash);
  audit(actor, "Added an agent", { target: { type: "channel", id, name: free }, permission: "project:manage", at: { project } });
  return { id, name: free, secret, key: key.secret };
}
type AgentRow = { project_id: string; name: string; kind: string; target: string; secret: string | null; heard_at: number | null; prompt: string | null };
function agentNamed(id: string, actor: Actor) {
  mayRun(actor);
  const row = readable().query<AgentRow, [string]>("SELECT * FROM channels WHERE id = ?").get(id);
  if (!row || !isAgent(row.kind)) throw new HttpError(404, "This agent does not exist.");
  return { ...row, kind: row.kind };
}
export function changeAgent({ id, address, token, prompt }: { id: string; address?: string; token?: string; prompt?: string }, actor: Actor) {
  const agent = agentNamed(id, actor);
  const person = personOf(actor);
  if (address !== undefined) {
    const allowPrivate = mayUsePrivateAddress(actor);
    checkAddress(address, { allowPrivate, requireHttps: config.mode === "server" });
    if (agent.kind === "claude" && !/^https:\/\/api\.anthropic\.com\/v1\/claude_code\/routines\/[\w-]+\/fire$/.test(address)) throw new HttpError(400, "The address of a routine ends with /fire.");
    db.query("UPDATE channels SET target = ?, allow_private = ? WHERE id = ?").run(sealChannel(address), allowPrivate ? 1 : 0, id);
  }
  if (token !== undefined) db.query("UPDATE channels SET secret = ? WHERE id = ?").run(sealChannel(token), id);
  if (prompt !== undefined) db.query("UPDATE channels SET prompt = ? WHERE id = ?").run(prompt.trim() || null, id);
  heldBy(person, { id, project: agent.project_id, name: agent.name });
  audit(actor, "Changed an agent", { target: { type: "channel", id, name: agent.name }, permission: "project:manage", at: { project: agent.project_id } });
  return { ok: true };
}
/** Another one for one that was lost, or seen. The old one stops at once. */
export function renewAgent({ id, which }: { id: string; which: "secret" | "key" }, actor: Actor) {
  const agent = agentNamed(id, actor);
  const person = personOf(actor);
  const key = which === "key" ? newKey() : null;
  const secret = which === "secret" && agent.kind !== "claude" ? newSecret() : null;
  db.query("UPDATE channels SET key_hash = coalesce(?, key_hash), secret = coalesce(?, secret), heard_at = NULL WHERE id = ?").run(key && key.hash, secret && sealChannel(secret), id);
  heldBy(person, { id, project: agent.project_id, name: agent.name });
  audit(actor, "Renewed a secret of an agent", { target: { type: "channel", id, name: agent.name }, permission: "project:manage", at: { project: agent.project_id } });
  return { secret, key: key && key.secret };
}
export function removeAgent(id: string, actor: Actor) {
  const agent = agentNamed(id, actor);
  personOf(actor);
  const used = triggersOf(agent.project_id).filter(({ tells, from }) => from === "app" && tells?.includes(agent.name));
  if (used.length) throw new HttpError(409, `${used.map(({ name }) => name).join(", ")} ${used.length === 1 ? "starts" : "start"} it. Remove ${used.length === 1 ? "that trigger" : "those triggers"} first.`);
  db.query("DELETE FROM channels WHERE id = ?").run(id);
  audit(actor, "Removed an agent", { target: { type: "channel", id, name: agent.name }, permission: "project:manage", at: { project: agent.project_id } });
  return { ok: true };
}
export function agentPage(id: string, actor: Actor, now = Date.now()) {
  const { name, kind, target, secret, heard_at, prompt } = agentNamed(id, actor);
  const kept = openChannel(target);
  const address = kept ?? "";
  const test = readable().query<Session, [string]>("SELECT * FROM agent_session WHERE channel_id = ? AND about_kind = 'test' ORDER BY created_at DESC LIMIT 1").get(id);
  return { id, name, kind, /** Only its host: the rest of it is a secret. */ host: address ? new URL(address).host : null, /** Sealed with another secret of this server. */ unreadable: { address: kept === null, secret: isLost(secret) }, heard: heard_at, prompt: prompt ?? promptFor(kind), mcp: `${config.publicUrl}/mcp`, project: here(), environment: config.alertEnvironment, /** What its last test sent. */ event: test && eventOf(test), test: test && { at: test.created_at, sent: test.sent_at, heard: test.heard_at, refused: test.refused, silent: Boolean(test.sent_at && !test.heard_at && now - test.sent_at > SILENT) } };
}

const isLost = (kept: string | null) => kept !== null && openChannel(kept) === null;

/** What each program is given before it has an address. */
export const connectTexts = () => ({ t3: t3Text(here()), claude: promptFor("claude"), agent: promptFor("agent"), event: testEvent(here()), mcp: `${config.publicUrl}/mcp`, /** Another machine cannot reach it. */ isLocal: /^https?:\/\/(localhost|127\.|\[::1\])/.test(config.publicUrl) });

/** Those that Vigie starts, for the page that says who the agents are. */
export function startedAgents(actor: Actor, now = Date.now()) {
  const project = mayRun(actor);
  const sessions = readable().query<Session, [string, number]>("SELECT * FROM agent_session WHERE project_id = ? AND created_at > ? ORDER BY created_at DESC").all(project, now - DAYS * DAY);
  const triggers = triggersOf(project).filter(({ on }) => on);
  const agents = agentsOf(project);
  return agents.map(({ id, name, target, secret, heard_at }) => {
    const own = sessions.filter(({ channel_id }) => channel_id === id);
    const stands = own[0] && standsAt(own[0], now);
    return { id, name, heard: heard_at, /** What starts it. */ starts: [...new Set(triggers.filter((one) => agentIn(one, agents)?.id === id).map(({ when }) => when))], /** What is wrong with it now, or that it was never tried. */ trouble: isLost(target) || isLost(secret) ? "Secret unreadable" : stands?.bad ? stands.word : !openChannel(target) || !heard_at ? "Not connected" : null, /** In the last week, day by day. */ days: byDay(own.filter(({ about_kind }) => about_kind !== "test").map(({ created_at }) => created_at), now) };
  });
}

const NOTHING: Rights = { names: false, requeue: false, edit: false };
/** Starts it for nothing, to see that it answers. */
export async function testAgent(id: string, actor: Actor, now = Date.now()) {
  const agent = agentNamed(id, actor);
  if (!openChannel(agent.target)) throw new HttpError(400, "Give its address first.");
  const busy = busyWith(id, now);
  if (busy?.about_kind === "test") endSession(busy.id, now);
  else if (busy) throw new HttpError(409, `It is at work on something. Try again when it is done.`);
  const made = openSession({ project: agent.project_id, environment: config.alertEnvironment, trigger: null, happening: null, kind: "test", about: { kind: "test", id: "" }, agent: { id, name: agent.name }, actsFor: personOf(actor), rights: NOTHING }, now);
  await startDue(now);
  return { id: made.id };
}
/** A person asks, about one issue: no limit counts, and the agent acts for them. */
export async function askAgent({ issue, agent: id, note = "", trigger }: { issue: string; agent: string; note?: string; /** Tried from its page, with the rights it gives. */ trigger?: { rights: Rights } }, actor: Actor, now = Date.now()) {
  const { environment } = toChange<{ project_id: string; environment: string }>(actor, "issues:write", "issues", issue);
  const agent = agentNamed(id, actor);
  if (!openChannel(agent.target)) throw new HttpError(400, "Give its address first.");
  if (busyWith(id, now)) throw new HttpError(409, `${agent.name} is at work on something else. Try again when it is done.`);
  if (note.trim()) db.query("INSERT INTO issue_activity (fingerprint, at, actor, action, note) VALUES (?, ?, ?, 'Commented', ?)").run(issue, now, actor.name, note.trim());
  const made = openSession({ project: agent.project_id, environment, trigger: null, happening: null, kind: "issue.asked", about: { kind: "issue", id: issue }, agent: { id, name: agent.name }, actsFor: personOf(actor), rights: trigger?.rights ?? { ...NOTHING, requeue: true } }, now);
  audit(actor, "Started an agent", { target: { type: "issue", id: issue }, permission: "project:manage", at: { project: agent.project_id, environment }, reason: agent.name });
  await startDue(now);
  return { id: made.id };
}
export function stopSession(id: string, actor: Actor) {
  const found = session(id);
  if (!found || found.project_id !== here()) throw new HttpError(404, "This session does not exist.");
  allow(actor.access, "issues:write", { project: found.project_id, environment: found.environment });
  endSession(id);
  audit(actor, "Took the key of an agent back", { target: { type: "session", id, name: found.agent }, permission: "issues:write", at: { project: found.project_id, environment: found.environment } });
  return { ok: true };
}

export type Step = { at: number; kind: "traces" | "release" | "test" | "pull" | "logs" | "issue"; says: string; found: string; to: string | null };
/** What an agent did for one issue: what it read is what Vigie answered, the rest is its word. */
export function sessionsOf(issue: string, actor: Actor, now = Date.now()) {
  const all = readable().query<Session, [string]>("SELECT * FROM agent_session WHERE about_kind = 'issue' AND about = ? ORDER BY created_at DESC LIMIT 20").all(issue);
  const last = all[0];
  const agents = mayDo(actor, "project:manage") ? agentsOf(here()).filter(({ target }) => openChannel(target)).map(({ id, name }) => ({ id, name })) : [];
  return { /** Those this person may start. */ agents, asks: approvalsOver(issue, actor, now), session: last ? sessionOf(last, all, now) : null };
}
function sessionOf(last: Session, all: readonly Session[], now: number) {
  const names = { issues: issuesNamed(), alerts: alertsNamed() };
  const calls = db.query<{ at: number; tool: string; arguments: string }, [string]>("SELECT at, tool, arguments FROM agent_call WHERE agent_grant_id = ? AND result = 'done' ORDER BY at LIMIT 200").all(last.id).map((call) => ({ ...call, id: idIn(call.arguments) }));
  const reports = readable().query<{ at: number; state: string; says: string }, [string]>("SELECT at, state, says FROM agent_report WHERE session_id = ? ORDER BY at").all(last.id);
  const traces = calls.filter(({ id }) => /^(trace|request|call):/.test(id));
  const releases = calls.filter(({ id, tool }) => id.startsWith("release:") || tool === "compare");
  const steps: Step[] = [
    ...(traces.length ? [{ at: traces[0]!.at, kind: "traces" as const, says: "Traces", found: String(new Set(traces.map(({ id }) => id)).size), to: `/traces/${encodeURIComponent(traces[0]!.id.replace(/^\w+:/, "").replace(/\/.*$/, ""))}` }] : []),
    ...releases.slice(0, 1).map(({ at, id }): Step => ({ at, kind: "release", says: id ? shortRelease(id.replace(/^release:/, "")) : "Releases", found: "Compared", to: id ? `/services/releases/${encodeURIComponent(id.replace(/^release:/, ""))}` : null })),
    ...reports.filter(({ state }) => state === "tested").slice(-1).map(({ at }): Step => ({ at, kind: "test", says: "Test", found: "Failed, then passed", to: last.pull_url })),
    ...(last.pull ? [{ at: reports.findLast(({ state }) => state === "fix")?.at ?? last.ended_at ?? now, kind: "pull" as const, says: `#${last.pull}`, found: "Opened", to: last.pull_url }] : []),
  ].toSorted((a, b) => a.at - b.at);
  return {
    ...rowOf(last, names, triggersOf(last.project_id), now), says: last.says, channel: last.channel_id, steps, thread: last.thread_url, isOpen: !last.ended_at && !last.refused && Boolean(last.sent_at),
    fix: last.diff ? { file: last.file, diff: last.diff, pull: last.pull, url: last.pull_url } : null,
    started: last.sent_at ?? last.created_at, before: all.slice(1).map((one) => rowOf(one, names, [], now)),
  };
}
const idIn = (given: string) => { try { const { id } = JSON.parse(given) as { id?: unknown }; return typeof id === "string" ? id : ""; } catch { return ""; } };
