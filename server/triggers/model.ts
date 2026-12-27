import type { AlertRule } from "../../sdk/v1.ts";
import { definitionsOf } from "../definitions/store.ts";
import { db } from "../state/db.ts";
import { type Happening } from "../state/happenings.ts";

/** When this happens, and only then, tell channels or start an agent. */
export type Trigger = {
  id: string;
  project: string;
  name: string;
  when: Happening["kind"];
  only: Only;
  /** The names of channels. Null: every channel of people. */
  tells: string[] | null;
  /** Of an agent. Null when it tells people. */
  limits: Limits | null;
  rights: Rights | null;
  on: boolean;
  /** What happened before is not its business. */
  since: number;
  /** Whom an agent acts for. */
  actsFor: string | null;
  /** "alert": it is what that alert tells, and is kept in it. "code": in the files. "usual": what Vigie does until someone says otherwise. */
  from: "app" | "alert" | "code" | "usual";
};
export type Only = { service?: string; error?: string; alert?: string; /** More customers than that. */ over?: number };
export type Limits = { aDay: number };
export type Rights = { /** Sees who customers are. */ names: boolean; /** May ask to run jobs again. */ requeue: boolean; /** May ask to change issues and alerts. */ edit: boolean };

/** Programs that are started. The other channels are told. */
export const AGENTS = ["t3", "claude", "agent"] as const;
export type AgentKind = (typeof AGENTS)[number];
export const isAgent = (kind: string): kind is AgentKind => (AGENTS as readonly string[]).includes(kind);
export type AgentChannel = { id: string; project_id: string; name: string; kind: AgentKind; target: string; secret: string | null; prompt: string | null; heard_at: number | null; allow_private: number };
const agents = db.query<AgentChannel, [string]>(`SELECT id, project_id, name, kind, target, secret, prompt, heard_at, allow_private FROM channels WHERE project_id = ? AND kind IN ('${AGENTS.join("', '")}') ORDER BY name`);
export const agentsOf = (project: string) => agents.all(project);

type Row = { id: string; project_id: string; name: string; at_moment: Trigger["when"]; only_if: string; tells: string | null; limits: string | null; rights: string | null; acts_for: string | null; is_on: number; since: number };
const rows = db.query<Row, [string]>("SELECT * FROM triggers WHERE project_id = ? ORDER BY created_at, id");
const triggerOf = (row: Row): Trigger => ({
  id: row.id, project: row.project_id, name: row.name, when: row.at_moment, only: JSON.parse(row.only_if) as Only,
  tells: row.tells === null ? null : (JSON.parse(row.tells) as string[]),
  limits: row.limits === null ? null : (JSON.parse(row.limits) as Limits),
  rights: row.rights === null ? null : (JSON.parse(row.rights) as Rights),
  on: row.is_on === 1, since: row.since, actsFor: row.acts_for, from: row.id.startsWith("usual-") ? "usual" : "app",
});

const plain = { only: {}, limits: null, rights: null, on: true, since: 0, actsFor: null } as const;
/** An alert that names no channel, and an issue that came back, are for everyone. Kept nowhere until someone changes them. */
const USUAL = [
  { id: "usual-alerts", name: "Every alert", when: "alert.fired" },
  { id: "usual-back", name: "Every issue back", when: "issue.came_back" },
] as const;

const alerting = db.query<{ id: string; name: string; rule: string; managed_in: string }, [string]>("SELECT id, name, rule, managed_in FROM alerts WHERE project_id = ? AND paused = 0 AND json_extract(rule, '$.notify') IS NOT NULL ORDER BY name");
const list = (names: string | readonly string[] | undefined) => [names ?? []].flat();

/** Every trigger of a project, wherever each is kept: one shape, and one place that is asked. */
export function triggersOf(project: string): Trigger[] {
  const kept = rows.all(project).map(triggerOf);
  const usual = USUAL.filter(({ id }) => !kept.some((one) => one.id === id)).map((one): Trigger => ({ ...plain, ...one, project, tells: null, from: "usual" }));
  const errors = Object.entries(definitionsOf(project).manifest.errors).filter(([, { notify }]) => notify?.length).map(([error, { notify }]): Trigger => ({ ...plain, id: `error:${error}`, project, name: error, when: "issue.new", only: { error }, tells: [...notify!], from: "code" }));
  const alerts = alerting.all(project).map(({ id, name, rule, managed_in }): Trigger => ({ ...plain, id: `alert:${id}`, project, name, when: "alert.fired", only: { alert: id }, tells: list((JSON.parse(rule) as AlertRule).notify), from: managed_in === "code" ? "code" : "alert" }));
  return [...kept, ...usual, ...errors, ...alerts];
}

/** The agent a trigger starts, when it starts one. */
export const agentIn = (trigger: Pick<Trigger, "tells">, all: readonly AgentChannel[]) => all.find(({ name }) => trigger.tells?.includes(name));

/**
 * Which channels an alert tells when it fires: its own, or everyone, and those of the triggers that watch it. Null: nobody
 * wants to know. One that names an agent only goes on telling people as if it named nobody: an alert is never silent by accident.
 */
export function toldBy(alert: { id: string; project_id: string }, rule: Pick<AlertRule, "notify">, triggers = triggersOf(alert.project_id)): string[] | null {
  const named = new Set(agentsOf(alert.project_id).map(({ name }) => name));
  const people = (names: readonly string[]) => names.filter((name) => !named.has(name));
  const watching = triggers.filter(({ from, on, when, only }) => (from === "app" || from === "usual") && on && when === "alert.fired" && (only.alert ?? alert.id) === alert.id);
  const own = people(list(rule.notify));
  if (!own.length && watching.some(({ tells }) => tells === null)) return [];
  const all = [...new Set([...own, ...watching.flatMap(({ tells }) => people(tells ?? []))])];
  if (all.length) return all;
  return null;
}
