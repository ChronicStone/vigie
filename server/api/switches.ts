import { identity } from "../access/personal.ts";
import { registry } from "../extensions/index.ts";
import { appDb, loadPeople, personName, readOnly } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { mirrorFresh } from "../mirror.ts";
import { authDb } from "../state/auth-db.ts";
import { isOff, standsIn } from "../state/stands.ts";
import { dt } from "./http.ts";
import { keep } from "./keep.ts";
import { APPLICATION, ofApplication } from "./place.ts";

/** A switch of the app: while it is off, the work of its queues is recorded and kept, and nobody takes it. */
export type Switch = {
  key: string;
  on: boolean;
  /** The app could not read it, so it holds its work as if it was off. */
  unavailable: boolean;
  about: string;
  /** The queues it holds while it is off. */
  queues: string[];
  /** 0 when nobody ever changed it: it is as the app has it by default. */
  since: number;
  /** When it goes back by itself, or 0. */
  until: number;
  reason: string;
  who: string;
  /** How it is when nobody has changed it. */
  usual: boolean;
  /** Names its last change, so that whoever turns it says which one they saw. Null when nobody ever changed it. */
  revision: string | null;
  /** The app lets Vigie turn it. */
  turns: boolean;
};
type Change = { key: string; enabled: number; reason: string; by: string; at: number };

const RECENT = 5 * 60_000;
/** How the app is told who turned a switch here, beside its own people. */
export const FROM_VIGIE = "vigie:";
/** Someone of the app, or someone who turned it from here: a person, an agent for a person, or a key. */
export function nameOf(id: string) {
  if (!id.startsWith(FROM_VIGIE)) return id ? personName(id) || id : "";
  const own = id.slice(FROM_VIGIE.length);
  if (own === "local") return process.env.USER ?? "You";
  const known = authDb.query<{ name: string }, [string]>("SELECT name FROM user WHERE id = ?1 UNION ALL SELECT coalesce(g.client_name, 'An agent') || ' for ' || u.name FROM agent_grant g JOIN user u ON u.id = g.user_id WHERE g.id = ?1 UNION ALL SELECT s.name FROM token t JOIN service_account s ON s.id = t.service_account_id WHERE t.id = ?1 LIMIT 1").get(own);
  return known?.name ?? "Someone in Vigie";
}
/** The last change of each switch before a moment. */
const lastChanges = (env: string, to: number) =>
  query<Change>("SELECT Key AS key, argMax(Enabled, CreatedAt) AS enabled, argMax(Reason, CreatedAt) AS reason, argMax(UserId, CreatedAt) AS by, toUnixTimestamp64Milli(max(CreatedAt)) AS at FROM switch_changes WHERE Environment = {env:String} AND CreatedAt <= toDateTime64({to:String}, 3) GROUP BY key", { params: { env, to: dt(to) } });

/** The switches of an app that has a table of its own for them, which Vigie may read. */
async function fromTable(env: string): Promise<Switch[]> {
  const held = Map.groupBy(Object.entries(registry.catalog.tasks).filter(([, info]) => info.switch), ([, info]) => info.switch!);
  if (!held.size || !appDb() || !ofApplication(env)) return [];
  const rows = await keep("feature flags", 5_000, () => readOnly<{ key: string; enabled: boolean }>("SELECT key, enabled FROM feature_flag", [], 3000)).catch(() => []);
  const last = new Map((rows.length ? await lastChanges(env, Date.now()) : []).map((one) => [one.key, one]));
  return rows.filter(({ key }) => held.has(key)).map(({ key, enabled }): Switch => {
    const change = last.get(key);
    const said = change && Boolean(change.enabled) === enabled ? change : undefined;
    return { key, on: enabled, unavailable: false, about: "", queues: held.get(key)!.map(([kind]) => kind), since: said ? Number(said.at) : 0, until: 0, reason: said?.reason ?? "", who: nameOf(said?.by ?? ""), usual: true, revision: null, turns: false };
  });
}

/** Every switch that can hold work, as it stood at that moment. */
export async function switchesAt(env: string, to = Date.now()): Promise<Switch[]> {
  await loadPeople();
  const own = standsIn(env).switches.map((one): Switch => ({ key: one.key, on: one.enabled, unavailable: Boolean(one.unavailable), about: one.description ?? "", queues: one.kinds ?? [], since: one.since ?? 0, until: one.until ? Date.parse(one.until) : 0, reason: one.reason ?? "", who: nameOf(identity("person", one.by ?? "", env)), usual: one.default ?? true, revision: one.revision ?? null, turns: Boolean(one.turns) }));
  const known = new Set(own.map(({ key }) => key));
  const now = [...own, ...(await fromTable(env)).filter(({ key }) => !known.has(key))];
  if (!now.length || Date.now() - to < RECENT) return now;
  const [before, after] = await Promise.all([
    lastChanges(env, to),
    query<{ key: string; was: number }>("SELECT Key AS key, argMin(PreviousEnabled, CreatedAt) AS was FROM switch_changes WHERE Environment = {env:String} AND CreatedAt > toDateTime64({to:String}, 3) GROUP BY key", { params: { env, to: dt(to) } }),
  ]);
  const [then, later] = [new Map(before.map((one) => [one.key, one])), new Map(after.map((one) => [one.key, Boolean(one.was)]))];
  return now.map((one) => {
    if (one.since <= to) return { ...one, unavailable: false };
    const change = then.get(one.key);
    return change ? { ...one, on: Boolean(change.enabled), unavailable: false, since: Number(change.at), until: 0, reason: change.reason, who: nameOf(change.by) } : { ...one, on: later.get(one.key) ?? one.on, unavailable: false, since: 0, until: 0, reason: "", who: "" };
  });
}

/** By queue, the switch that holds it. */
export function holding(switches: readonly Switch[]): ReadonlyMap<string, Switch> {
  return new Map(switches.filter(({ on, unavailable }) => isOff({ enabled: on, unavailable })).flatMap((one) => one.queues.map((queue) => [queue, one] as const)));
}

/** By queue, when a switch let go of what it held. That did not wait for anybody before. */
export const letGo = (switches: readonly Switch[]): ReadonlyMap<string, number> => new Map(switches.filter(({ on, since }) => on && since).flatMap(({ queues, since }) => queues.map((queue) => [queue, since] as const)));

export type SwitchChange = { enabled: boolean; reason: string; who: string; at: number };
/** Who turned a switch on or off, when and why. */
export async function switchHistory({ key, env = APPLICATION.environment }: { key: string; env?: string }): Promise<SwitchChange[]> {
  try {
    const own = standsIn(env).switches.some((one) => one.key === key);
    // Without a way to the app, what was copied last is all there is.
    if (own || mirrorFresh() || !appDb() || !ofApplication(env)) {
      const copied = await query<Change>("SELECT Key AS key, Enabled AS enabled, Reason AS reason, UserId AS by, toUnixTimestamp64Milli(CreatedAt) AS at FROM switch_changes WHERE Key = {key:String} AND Environment IN ({env:String}, '') ORDER BY CreatedAt DESC LIMIT 1 BY CreatedAt LIMIT 20", { params: { key, env } });
      if (copied.length) {
        await loadPeople();
        return copied.map(({ enabled, reason, by, at }) => ({ enabled: Boolean(enabled), reason, who: nameOf(by), at: Number(at) }));
      }
    }
    if (own || !appDb() || !ofApplication(env)) return [];
    const rows = await readOnly<{ enabled: boolean; reason: string | null; userId: string | null; createdAt: string }>('SELECT enabled, reason, "userId", "createdAt" FROM feature_flag_change WHERE key = $1 ORDER BY "createdAt" DESC LIMIT 20', [key], 3000);
    await loadPeople();
    return rows.map((row) => ({ enabled: row.enabled, reason: row.reason ?? "", who: nameOf(identity("person", row.userId ?? "", env)), at: new Date(row.createdAt).getTime() }));
  } catch {
    return [];
  }
}

/** The same, as a page shows it. */
export const switchedOf = async (one: { key: string; env?: string }) => (await switchHistory(one)).map(({ enabled, ...change }) => ({ on: enabled, ...change }));
