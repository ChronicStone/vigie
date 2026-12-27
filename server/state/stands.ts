import { z } from "zod";
import type { ClockNow, KindNow, SwitchNow } from "../../sdk/outbox.ts";
import type { Presses } from "../../sdk/press.ts";
import { type OfProject } from "../access/types.ts";
import { db } from "./db.ts";
import { nextRun } from "./heartbeats.ts";
import { readable } from "./readable.ts";

/** `since`: when it became on or off. Not there when nobody ever changed it. */
export type SwitchKept = Omit<SwitchNow, "by"> & { by?: string; since?: number };
export type Stands = { kinds: KindNow[]; switches: SwitchKept[]; clocks?: ClockNow[]; /** What the app lets Vigie do to the jobs of its outbox. */ presses?: Presses[] };
/** One row of `switch_changes`. */
export type SwitchChange = { Id: string; Project: string; Environment: string; Key: string; Enabled: 0 | 1; PreviousEnabled: 0 | 1; Reason: string; UserId: string; CreatedAt: string };
type Place = { project: OfProject; environment: string; service: string };

// An app sends it, so it is read as whatever it is: a number may come as text, and what cannot be read is left out.
const [text, count, moment] = [z.string().max(2_000), z.coerce.number().int().nonnegative().catch(0), z.iso.datetime().optional().catch(undefined)];
const flag = z.union([z.boolean(), z.enum(["true", "false"]).transform((said) => said === "true")]);
const said = text.optional().catch(undefined);
/** An hour of nowhere, or a cron nobody can read, would stop the whole page of the schedules. */
function isTime({ cron = "0 0 * * *", timezone = "UTC" }: Pick<ClockNow, "cron" | "timezone">) {
  try {
    return nextRun({ cron, timezone }, Date.now()) !== null;
  } catch {
    return false;
  }
}
const KIND = z.object({ kind: text, due: count, scheduled: count, running: count, held: count, oldestAt: moment, switch: said });
const SWITCH = z.object({ key: text, enabled: flag, unavailable: flag.optional().transform((is) => (is ? (true as const) : undefined)), default: flag.optional().catch(undefined), description: said, kinds: z.array(text).optional().catch(undefined), until: moment, changedAt: moment, reason: said, by: said, revision: said, turns: flag.optional().transform((is) => (is ? (true as const) : undefined)).catch(undefined) });
const CLOCK = z.object({ kind: text, every: z.coerce.number().positive().optional().catch(undefined), at: z.string().regex(/^\d\d?:\d\d$/).optional().catch(undefined), timezone: said, monthDay: z.coerce.number().int().min(1).max(31).optional().catch(undefined), cron: said, next: moment, switch: said }).refine(isTime);
const WHERE = z.array(z.enum(["waiting", "scheduled", "failed", "cancelled", "skipped"])).optional().catch(undefined);
const PRESSES = z.object({ can: z.object({ requeue: WHERE, "run-now": WHERE, cancel: WHERE, ignore: WHERE, purge: WHERE }), kinds: z.array(text).max(2_000) });
const MOST = 2_000;
const listOf = <T>(schema: z.ZodType<T>, json: string | undefined): T[] => {
  try {
    const held: unknown = JSON.parse(json || "[]");
    return Array.isArray(held) ? held.slice(0, MOST).flatMap((one) => schema.safeParse(one).data ?? []) : [];
  } catch {
    return [];
  }
};
/** What the message does not speak of stays as it was: one process of a service may run its clocks, and another its outbox. */
const partOf = <T>(schema: z.ZodType<T>, json: string | undefined) => (json === undefined ? undefined : listOf(schema, json));
export const standsFrom = (fields: Record<string, string>): Stands => ({ kinds: listOf(KIND, fields["stands.kinds"]), switches: listOf(SWITCH, fields["stands.switches"]), clocks: partOf(CLOCK, fields["stands.clocks"]), presses: partOf(PRESSES, fields["stands.presses"]) });
export function switchFrom(fields: Record<string, string>): SwitchKept | null {
  const own = Object.fromEntries(Object.entries(fields).flatMap(([name, value]) => (name.startsWith("switch.") ? [[name.slice(7), value]] : [])));
  return SWITCH.safeParse({ ...own, by: fields["user.id"], kinds: listOf(text, own.kinds) }).data ?? null;
}

const at = (moment: string | undefined) => (moment ? Date.parse(moment) : 0);
/** One that cannot be read holds its tasks too. */
export const isOff = ({ enabled, unavailable }: { enabled: boolean; unavailable?: boolean }) => !enabled || Boolean(unavailable);
/** A count that was made while somebody pressed may have read the switch just before. */
const MEANWHILE = 5_000;

/** What became of a switch between two times it was said: how it is now, and what happened to it meanwhile. */
export function changed(known: SwitchKept | undefined, now: SwitchKept, saidAt: number): { kept: SwitchKept; change?: { at: number; reason: string; by: string } } {
  const usual = now.default ?? true;
  if (!known && now.unavailable) return { kept: { ...now, enabled: usual } };
  // A switch keeps who changed it last once that is over. When it is as usual, it may be over since a while.
  if (!known) return now.changedAt && now.enabled !== usual ? { kept: { ...now, since: at(now.changedAt) }, change: { at: at(now.changedAt), reason: now.reason ?? "", by: now.by ?? "" } } : { kept: { ...now, reason: undefined, by: undefined } };
  // The app could not read it, which is not a change that somebody made.
  if (now.unavailable) return { kept: { ...known, unavailable: true } };
  if (at(now.changedAt) < at(known.changedAt) && saidAt < at(known.changedAt) + MEANWHILE) return { kept: known };
  const flipped = known.enabled !== now.enabled;
  if (now.changedAt && at(now.changedAt) > at(known.changedAt)) return { kept: { ...now, since: flipped || !known.since ? at(now.changedAt) : known.since }, change: { at: at(now.changedAt), reason: now.reason ?? "", by: now.by ?? "" } };
  if (!flipped) return { kept: { ...now, reason: known.reason, by: known.by, since: known.since } };
  // Nobody touched it: its time was over, or a release gave it another default.
  const over = at(known.until);
  const [when, reason] = over && over <= saidAt ? [over, "Its time was over"] : [saidAt, "Its default changed"];
  return { kept: { ...now, since: when, reason, by: undefined, until: undefined }, change: { at: when, reason, by: "" } };
}

const rowOf = ({ project, environment, service }: Place) => db.query<{ at: number; said: string }, [string, string, string]>("SELECT at, said FROM queue_stands WHERE project_id = ? AND environment = ? AND service = ?").get(project.id, environment, service);
const keep = ({ project, environment, service }: Place, when: number, stands: Stands) =>
  void db.query("INSERT INTO queue_stands (project_id, environment, service, at, said) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO UPDATE SET at = excluded.at, said = excluded.said").run(project.id, environment, service, when, JSON.stringify(stands));

const changeRow = ({ project, environment }: Place, { key, enabled }: SwitchKept, before: boolean, change: { at: number; reason: string; by: string }): SwitchChange => ({
  // Whoever says it twice, or two that say it, say one change.
  Id: Bun.hash(`${project.id} ${environment} ${key} ${change.at}`).toString(36), Project: project.dataKey, Environment: environment, Key: key, Enabled: enabled ? 1 : 0, PreviousEnabled: before ? 1 : 0,
  Reason: change.reason, UserId: change.by, CreatedAt: new Date(change.at).toISOString().slice(0, 23).replace("T", " "),
});

/** Keeps how it stands, and gives its switches with what happened to them since the last time. */
export function noteStands(place: Place, when: number, stands: Stands): { switches: SwitchKept[]; changes: SwitchChange[] } {
  const row = rowOf(place);
  // One that was sent again, or by a worker that was slow to send it.
  if (row && row.at > when) return { switches: [], changes: [] };
  const before: Partial<Stands> = row ? (JSON.parse(row.said) as Stands) : {};
  const known = new Map((before.switches ?? []).map((one) => [one.key, one]));
  const changes: SwitchChange[] = [];
  const switches = stands.switches.map((now) => {
    const was = known.get(now.key);
    const { kept, change } = changed(was, now, when);
    if (change) changes.push(changeRow(place, kept, was?.enabled ?? !kept.enabled, change));
    return kept;
  });
  keep(place, when, { ...stands, clocks: stands.clocks ?? before.clocks, presses: stands.presses ?? before.presses, switches });
  return { switches, changes };
}

/** Somebody changed one just now. How many tasks it holds is said by the next stand. */
export function noteSwitch(place: Place, when: number, now: SwitchKept): SwitchChange[] {
  const row = rowOf(place);
  const stands: Stands = row ? (JSON.parse(row.said) as Stands) : { kinds: [], switches: [] };
  const before = stands.switches.find(({ key }) => key === now.key);
  const { kept, change } = changed(before ?? { key: now.key, enabled: !now.enabled }, now, when);
  // The next stand of this app is not older than its change.
  if (change) keep(place, row?.at ?? when, { ...stands, switches: before ? stands.switches.map((one) => (one === before ? kept : one)) : [...stands.switches, kept] });
  return change ? [changeRow(place, kept, before?.enabled ?? !kept.enabled, change)] : [];
}

/** What the app answered when it was turned from here. So it is known at once, and what the app then sends says nothing new. */
export function noteTurned({ project, environment }: Omit<Place, "service">, when: number, said: unknown): SwitchChange[] {
  const now = SWITCH.safeParse(said).data;
  if (!now) return [];
  const services = db.query<{ service: string; said: string }, [string, string]>("SELECT service, said FROM queue_stands WHERE project_id = ? AND environment = ?").all(project.id, environment);
  const changes = services.flatMap(({ service, said }) => ((JSON.parse(said) as Stands).switches.some(({ key }) => key === now.key) ? noteSwitch({ project, environment, service }, when, now) : []));
  return [...new Map(changes.map((one) => [one.Id, one])).values()];
}

/** An app that says nothing more of its queue for that long has none. */
const GONE = 7 * 86_400_000;
/** How each queue of this environment stands. Two services of one app say the same, and the last word counts. */
export function standsIn(environment: string, now = Date.now()): Required<Stands> & { /** The last time each kind was counted. */ at: ReadonlyMap<string, number> } {
  const rows = readable().query<{ at: number; said: string }, [string, number]>("SELECT at, said FROM queue_stands WHERE environment = ? AND at > ? ORDER BY at").all(environment, now - GONE).map(({ at, said }) => ({ at, ...(JSON.parse(said) as Stands) }));
  const last = <T>(of: (stands: Stands) => readonly T[], name: (one: T) => string) => [...new Map(rows.flatMap((row) => of(row).map((one) => [name(one), one] as const))).values()];
  return {
    kinds: last(({ kinds }) => kinds, ({ kind }) => kind),
    switches: last(({ switches }) => switches, ({ key }) => key).map((one) => {
      // Its time went by since the app last said so.
      const over = at(one.until);
      return over && over <= now ? { ...one, enabled: one.default ?? true, since: over, reason: "Its time was over", by: undefined, until: undefined } : one;
    }),
    clocks: last(({ clocks = [] }) => clocks, ({ kind }) => kind),
    presses: rows.flatMap(({ presses = [] }) => presses),
    at: new Map(rows.flatMap((row) => row.kinds.map(({ kind }) => [kind, row.at] as const))),
  };
}
