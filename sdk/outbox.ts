/**
 * What the adapters say of an outbox: a queue in the app's own database, with its switches, its clocks and its
 * deliveries. Each function returns the event to send, so that every framework says it in the same words.
 */

import type { Presses } from "./press.ts";

/** How many runs of one job stand where, and since when the oldest one waits. */
export type KindNow = { kind: string; due: number; scheduled: number; running: number; held: number; oldestAt?: string; switch?: string };
/** `changedAt` is there once somebody changed it. Until then it follows its default. `revision` names that change, and `turns` says that the app lets Vigie turn it. */
export type SwitchNow = { key: string; enabled: boolean; unavailable?: true; default?: boolean; description?: string; kinds?: string[]; until?: string; changedAt?: string; reason?: string; by?: string; revision?: string; turns?: true };
/** When a kind runs by itself: every so many milliseconds, or at an hour of a time zone, on one day of the month or on all, or by the five fields of a cron. `next`: the run that is planned. */
export type ClockNow = { kind: string; every?: number; at?: string; cron?: string; timezone?: string; monthDay?: number; next?: string; switch?: string };
/** `unknown`: it may have left, nobody knows, and it is not sent again by itself. `already`: nothing was left to send of it, so nothing left twice. */
export type DeliveryNow = { name: string; id?: string; sent: number; unknown: number; failed: number; skipped: number; remaining?: number; already?: number };
export type InboxNow = { consumer: string; messageId?: string; duplicate: boolean };

/** The call by which Vigie turns a switch, in an app that allows it. */
export const TURN = "outbox/switch";
/** `revision` is the one that the person saw, null when nobody had ever changed it. A switch that changed since is not turned. */
export type Turn = { key: string; to: "on" | "off" | "default"; reason: string; until?: string; revision: string | null };
/** `refused` is a sentence for whoever asked. Nothing was changed then. */
export type Turned = { switch: SwitchNow; refused?: undefined } | { refused: string };

type Task = { id: string; kind: string; key?: string; run?: number; attempt?: number };

/** Undefined says nothing, and the logger of an app might keep it as an empty field. */
const only = <T extends object>(fields: T) => Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined && value !== null)) as T;
const person = (id: string | null | undefined) => (id ? { user: { id } } : {});

/** The queue as it stands, sent by a worker once a minute. Vigie keeps the last one, and it is not a line in the logs. `clocks` or `presses` left out stay as they were said last, maybe by another process. An empty list says that there are none. */
export const standsLike = (now: { kinds: KindNow[]; switches?: SwitchNow[]; clocks?: ClockNow[]; /** What Vigie may do here to a job, when the app allows it. */ presses?: Presses[] }) => ({
  operation: "outbox.stands", action: "outbox.stands", message: "The outbox as it stands",
  stands: { kinds: now.kinds.map(only), switches: (now.switches ?? []).map(only), ...(now.clocks && { clocks: now.clocks.map(only) }), ...(now.presses && { presses: now.presses }) },
});

/** Somebody turned a switch on or off. Who it was goes in the field of the person, so whoever sees aliases sees one here. */
export const switched = ({ by, ...change }: SwitchNow & { changedAt: string }) => ({
  operation: "switch.changed", action: "switch.changed", message: `${change.key} turned ${change.enabled ? "on" : "off"}`,
  switch: only(change), ...person(by),
});

/** A worker stopped saying it was at work, and its run was taken back. `worker` is the one that was lost. */
export const ranOut = ({ worker, over, ...task }: Task & { worker?: string | null; /** It has no try left. */ over: boolean }) => ({
  operation: task.kind, task: only(task), ...(worker ? { workerId: worker } : {}), outcome: "failed", reason: "LEASE_LOST",
  why: "Its worker stopped answering, so the job was taken back",
  taskOutcome: { type: over ? "FAILED" : "LEASE_LOST", code: "LEASE_LOST", reclaimed: true },
});

const ACTS = { cancel: ["cancelled", "CANCELLED"], ignore: ["failure ignored", "IGNORED"], requeue: ["queued again", "REQUEUED"], now: ["asked to run now", "REQUEUED", "RUN_NOW"] } as const;
/** A person cancelled a run, ignored a failure, queued it again, or had it run now. It is no try of the run. */
export const acted = ({ act, by, why, id, kind, key }: Task & { act: keyof typeof ACTS; by?: string | null; why?: string | null }) => {
  const [did, type, code = type] = ACTS[act];
  return { operation: kind, action: `task.${code.toLowerCase()}`, message: `${kind} ${did}${why ? `: ${why}` : ""}`, task: only({ id, kind, key }), ...person(by), outcome: "skipped", taskOutcome: only({ type, code, reason: why ?? undefined }) };
};

const COUNTS = ["sent", "unknown", "failed", "skipped", "remaining", "already"] as const;
/** What a run delivered, on its own event. A second delivery in the same run adds to the first. */
export function delivered(now: DeliveryNow, before?: DeliveryNow): { delivery: DeliveryNow } {
  if (!before) return { delivery: only(now) };
  const both = (field: "name" | "id") => [...new Set([before[field], now[field]].flatMap((said) => said?.split(", ") ?? []))].slice(0, 5).join(", ");
  const sums = Object.fromEntries(COUNTS.map((field) => [field, (before[field] ?? 0) + (now[field] ?? 0)])) as Record<(typeof COUNTS)[number], number>;
  return { delivery: only({ name: both("name"), id: both("id") || undefined, ...sums }) };
}

/** A message of a webhook or a broker came in. One that came before is not processed again. */
export const received = ({ consumer, messageId, duplicate }: InboxNow) => ({ inbox: only({ consumer, messageId, duplicate }) });
