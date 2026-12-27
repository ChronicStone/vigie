import type { AlertRule } from "../../sdk/v1.ts";
import { fmt } from "../alerts.ts";
import { workOf } from "../api/issues.ts";
import { config } from "../config.ts";
import { tellsOf } from "../definitions/known.ts";
import { ClickHouseError } from "../lib/clickhouse.ts";
import { type Notice } from "../notify.ts";
import { notifyChannels } from "../sending.ts";
import { db } from "../state/db.ts";
import { issueOf } from "../state/grouping.ts";
import { forVigie } from "../access/reading.ts";
import { customersHit } from "./customers.ts";
import { heldBy, type Started } from "./limits.ts";
import { agentIn, agentsOf, type Trigger, triggersOf } from "./model.ts";
import { busyWith, openSession, TOO_LATE } from "./sessions.ts";
import { startDue } from "./start.ts";

export type Happened = { id: number; project_id: string; environment: string; kind: Trigger["when"]; about: string; at: number; readable_at: number; value: number | null; quiet: number; release: string | null; of_page: number };
type Issue = { name: string; message: string; service: string; entry: string; regressed_in: string | null; resolved_at: number | null; status: string };
const DAY = 86_400_000;

const open = db.query<Happened & { seen: string | null }, []>("SELECT h.*, (SELECT group_concat(l.trigger_id, char(10)) FROM trigger_look l WHERE l.happening_id = h.id) AS seen FROM happening h WHERE h.settled_at IS NULL AND h.readable_at IS NOT NULL ORDER BY h.id");
/** Those that wait for a number of customers stay open for a day. So many of them are counted in one turn, and each in its turn. */
const COUNTED = 200;
let countedUpTo = 0;
/** The next ones after those of the last turn, and from the start again. */
export function inTurn<T extends { id: number }>(waiting: readonly T[], after: number, most = COUNTED): T[] {
  if (waiting.length <= most) return [...waiting];
  const from = waiting.findIndex(({ id }) => id > after);
  return [...waiting.slice(Math.max(0, from)), ...waiting.slice(0, Math.max(0, from))].slice(0, most);
}
const settle = db.query("UPDATE happening SET settled_at = ? WHERE id = ?");
const look = db.query("INSERT OR IGNORE INTO trigger_look (trigger_id, happening_id, at, held) VALUES (?, ?, ?, ?)");
const issueRow = db.query<Issue, [string]>("SELECT name, message, service, entry, regressed_in, resolved_at, status FROM issues WHERE fingerprint = ?");
const alertRow = db.query<{ id: string; name: string; rule: string; quiet_until: number | null }, [string]>("SELECT id, name, rule, quiet_until FROM alerts WHERE id = ?");

/** Whether a trigger is about this. How many customers it met is asked apart: that grows. */
export function isAbout({ when, only }: Pick<Trigger, "when" | "only">, { kind, about }: Pick<Happened, "kind" | "about">, issue: Pick<Issue, "name" | "service"> | null) {
  if (when !== kind) return false;
  if (only.alert !== undefined && only.alert !== about) return false;
  if (only.error !== undefined && only.error !== issue?.name) return false;
  return only.service === undefined || only.service === issue?.service;
}

const mine = db.query<Started, [string, string]>("SELECT about, kind, created_at AS at FROM agent_session WHERE project_id = ? AND trigger_id = ? AND refused IS NULL");
const inAll = db.query<Pick<Started, "at">, [string, number]>("SELECT created_at AS at FROM agent_session WHERE project_id = ? AND trigger_id IS NOT NULL AND refused IS NULL AND created_at > ?");
const ownFix = db.query("SELECT 1 FROM agent_session s JOIN github_pull p ON p.project_id = s.project_id AND p.number = s.pull WHERE s.project_id = ? AND s.trigger_id = ? AND p.version = ?");

/** Anyone can say something as a page. An agent starts over it only when somebody chose that service. */
export const isOfAnyPage = ({ of_page }: Pick<Happened, "of_page">, { service }: Trigger["only"]) => of_page === 1 && service === undefined;

/** What one trigger does about it: "wait" asks again at the next turn. */
function start(trigger: Trigger, happened: Happened, now: number): "started" | "wait" | string {
  const agent = agentIn(trigger, agentsOf(trigger.project));
  if (!agent) return "no agent";
  const event = { about: happened.about, kind: happened.kind, at: now, ownFix: Boolean(happened.release && ownFix.get(trigger.project, trigger.id, happened.release)), ofPage: isOfAnyPage(happened, trigger.only) };
  const held = heldBy(event, { mine: mine.all(trigger.project, trigger.id), all: inAll.all(trigger.project, now - DAY) }, trigger.limits ?? { aDay: 3 });
  if (held) return held;
  // Vigie was off, or the agent was at something else all that time.
  if (now - happened.readable_at > TOO_LATE && trigger.only.over === undefined) return "too late";
  if (busyWith(agent.id, now)) return "wait";
  openSession({ project: trigger.project, environment: happened.environment, trigger: trigger.id, happening: happened.id, kind: happened.kind, about: { kind: happened.kind.startsWith("alert.") ? "alert" : "issue", id: happened.about }, agent, actsFor: trigger.actsFor ?? "", rights: trigger.rights ?? { names: false, requeue: false, edit: false } }, now);
  return "started";
}

/** One turn: each trigger that is on looks once at each thing that happened, then agents and channels hear of it. */
export async function reactTo(now = Date.now()) {
  const all = open.all().map((one) => ({ ...one, about: one.kind.startsWith("alert.") ? one.about : issueOf(one.about) }));
  const triggers = new Map([...new Set(all.map(({ project_id }) => project_id))].map((project) => [project, triggersOf(project).filter(({ on }) => on)]));
  const wanted = all.map((happened) => {
    const seen = new Set(happened.seen?.split("\n"));
    // Alerts are watched in one environment, and so is what they lead to.
    const left = happened.environment !== config.alertEnvironment ? [] : triggers.get(happened.project_id)!.filter(({ id, when, since }) => when === happened.kind && !seen.has(id) && happened.readable_at >= since);
    const issue = !left.length || happened.kind.startsWith("alert.") ? null : issueRow.get(happened.about);
    const those = left.filter((trigger) => isAbout(trigger, happened, issue));
    return { happened, issue, those };
  });
  const counted = inTurn(wanted.filter(({ those }) => those.some(({ only }) => only.over !== undefined)).map(({ happened: { id, about, at, environment } }) => ({ id, about, at, environment })), countedUpTo);
  countedUpTo = counted.at(-1)?.id ?? 0;
  // The store is busy or away: those that ask for a number wait, the others do not.
  const hit = counted.length ? await forVigie(() => customersHit(counted, now)).catch((error: unknown) => { if (error instanceof ClickHouseError) return null; throw error; }) : null;

  for (const { happened, issue, those } of wanted) {
    let isOpen = false;
    const tells: Trigger[] = [];
    for (const trigger of those) {
      const { over } = trigger.only;
      if (over !== undefined && (hit?.get(happened.id) ?? 0) <= over) {
        isOpen = true;
        continue;
      }
      if (trigger.limits) {
        const alert = happened.kind.startsWith("alert.") ? alertRow.get(happened.about) : null;
        // Someone asked for silence and knows about it. Quiet hours are for people: an agent does not sleep.
        const did = (alert?.quiet_until ?? 0) > now ? "muted" : start(trigger, happened, now);
        if (did === "wait") isOpen = true;
        else look.run(trigger.id, happened.id, now, did === "started" ? null : did);
      } else {
        // Whom an alert tells when it fires is decided where its message is written.
        if (happened.kind !== "alert.fired") tells.push(trigger);
        look.run(trigger.id, happened.id, now, null);
      }
    }
    if (!isOpen || now - happened.readable_at > DAY) settle.run(now, happened.id);
    if (tells.length) await tell(happened, issue, tells);
  }
  await startDue(now);
}

/** One message, however many triggers wanted it. */
async function tell(happened: Happened, issue: Issue | null, triggers: readonly Trigger[]) {
  const { project_id: project } = happened;
  if (happened.quiet) return;
  const notice = noticeOf(happened, issue);
  if (!notice) return;
  // What the code says of an error counts more than "everyone".
  const named = triggers.map(({ tells: names, from }) => names ?? (from === "usual" && issue ? [...(tellsOf(issue.name, project) ?? [])] : []));
  const only = named.some((names) => !names.length) ? [] : [...new Set(named.flat())];
  await notifyChannels(notice, { project, only, alerts: happened.kind === "alert.worse" ? [happened.about] : [] }).catch((error: unknown) => console.error("Telling what happened failed:", error));
}

function noticeOf({ kind, about, at, value }: Happened, issue: Issue | null): Notice | null {
  if (kind === "alert.worse") {
    const alert = alertRow.get(about);
    if (!alert) return null;
    const rule = JSON.parse(alert.rule) as AlertRule;
    return { tone: "firing", title: `${alert.name} got worse`, summary: `Now ${fmt(rule, value ?? 0)}.`, fields: [{ label: "Since", at }], links: [{ label: "Open alert", url: `${config.publicUrl}/alerts/${encodeURIComponent(about)}` }] };
  }
  if (!issue) return null;
  const links = [{ label: "Open issue", url: `${config.publicUrl}/issues/${encodeURIComponent(about)}` }];
  if (kind === "issue.new") return { tone: "warning", title: `New: ${issue.name}`, summary: issue.message.slice(0, 500), fields: issue.entry ? [{ label: "In", value: workOf(issue.entry) }] : [], links };
  return { tone: "warning", title: `This came back: ${issue.name}`, summary: `Back in version ${issue.regressed_in || "unknown"}. ${issue.message}`.slice(0, 500), fields: issue.resolved_at ? [{ label: "Resolved", at: issue.resolved_at }] : [], links };
}
