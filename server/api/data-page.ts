import { forVigie } from "../access/reading.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { query } from "../lib/clickhouse.ts";
import { redactValue } from "../lib/redact.ts";
import { maskingFor, MaskingUnknown } from "../state/redaction.ts";
import { type Kind, KEPT, longestKept } from "../state/retention.ts";
import { type TELEMETRY_TABLES } from "../state/telemetry-tables.ts";
import { type Actor } from "./http.ts";
import { leftOut } from "./left-out.ts";
import { projectHere } from "./place.ts";
import { redaction } from "./redaction.ts";
import { retentionOf } from "./retention.ts";

const DAY = 86_400_000;
const RECENT = 14;

type Part = { table: (typeof TELEMETRY_TABLES)[number]; day: string; bytes: number };
/** What the disk holds, by the day it came in. Every table keeps one day to a part, so this reads sizes and no rows. */
const partsByDay = () => query<Part>("SELECT table, toString(toDate(partition)) AS day, sum(bytes_on_disk) AS bytes FROM system.parts WHERE active AND database = currentDatabase() AND table IN {tables:Array(String)} AND match(partition, '^\\\\d{4}-\\\\d{2}-\\\\d{2}$') GROUP BY table, day", { params: { tables: Object.keys(KEPT) } });
/** What a day brings to each table, over the last whole days: today is not over. */
function broughtBy(parts: readonly Part[], now: number) {
  const today = new Date(now).toISOString().slice(0, 10);
  const whole = parts.filter(({ day }) => day !== today && Date.parse(day) >= now - (RECENT + 1) * DAY);
  const days = Math.max(1, new Set(whole.map(({ day }) => day)).size);
  return [...Map.groupBy(whole, ({ table }) => table)].map(([table, all]) => ({ table, bytes: all.reduce((sum, { bytes }) => sum + Number(bytes), 0) / days }));
}

/** When the disk has no place left, if the next days bring what the last ones did and old ones go as they are told to. null: it settles before. */
export function fullAt(parts: readonly Part[], free: number, now: number, kept: Record<Kind, number>): number | null {
  if (free <= 0) return now;
  const brings = broughtBy(parts, now);
  const held = parts.map(({ table, day, bytes }) => ({ bytes: Number(bytes), goes: Date.parse(day) + kept[KEPT[table].as] * DAY }));
  for (let ahead = 1, before = 0; ahead <= Math.max(...Object.values(kept)); ahead++) {
    const gone = held.reduce((sum, { bytes, goes }) => (goes < now + ahead * DAY ? sum + bytes : sum), 0);
    const more = brings.reduce((sum, { table, bytes }) => sum + bytes * Math.min(ahead, kept[KEPT[table].as]), 0) - gone;
    if (more > free) return now + (ahead - 1 + (free - before) / (more - before)) * DAY;
    before = more;
  }
  return null;
}
export const diskFullAt = async (free: number, now: number) => fullAt(await partsByDay(), free, now, longestKept());

/** What each day left on the disk, by kind, from the oldest day there is of any to today. */
export function dayByDay(parts: readonly Part[], now: number, kept: Record<Kind, number>) {
  const today = Math.floor(now / DAY);
  const nth = ({ day }: Part) => Math.floor(Date.parse(day) / DAY);
  // A clock that was wrong once leaves a day years away: nothing is kept that long, nor comes from tomorrow.
  const oldest = today - Math.max(...Object.values(kept));
  const known = parts.filter((part) => nth(part) > oldest && nth(part) <= today);
  const first = Math.min(today, ...known.map(nth));
  const none = () => Array<number>(today - first + 1).fill(0);
  const kinds: Record<Kind, number[]> = { traces: none(), logs: none(), metrics: none(), summaries: none() };
  for (const part of known) kinds[KEPT[part.table].as][nth(part) - first]! += Number(part.bytes);
  return { start: first * DAY, step: DAY, kinds };
}

async function disk(now: number) {
  const [parts, [space]] = await forVigie(() => Promise.all([
    partsByDay(),
    query<{ free: number; total: number }>("SELECT sum(free_space) AS free, sum(total_space) AS total FROM system.disks"),
  ]));
  const full = longestKept();
  const bytes = parts.reduce((sum, { bytes }) => sum + Number(bytes), 0);
  return {
    bytes,
    whenFull: broughtBy(parts, now).reduce((sum, { table, bytes }) => sum + bytes * full[KEPT[table].as], 0),
    free: Number(space?.free ?? 0),
    /** The whole disk: what is neither free nor of Vigie is of others. */
    total: Number(space?.total ?? 0),
    days: dayByDay(parts, now, full),
  };
}

/** Lines as an app would write them. What Vigie keeps of each is worked out by the rules in use, not written here. */
const EXAMPLES = [
  { key: "", text: "Signed in ines@comptoir-lune.example" },
  { key: "", text: "Charge refused for card 4970 1012 3456 7893" },
  { key: "", text: "Called Parcelo with Bearer 9f2c4e81b7a60d35" },
  { key: "", text: "GET /reset-password/q8Xv0fJm2Lr7" },
];
function examples(project: string) {
  try {
    const rules = maskingFor(project);
    return EXAMPLES.map(({ key, text }) => ({ before: text, after: redactValue(key, text, rules, () => {}) }));
  } catch (error) {
    if (!(error instanceof MaskingUnknown)) throw error;
    return [];
  }
}

export async function dataPage(actor: Actor, now = Date.now()) {
  const project = projectHere() ?? DEFAULT_PROJECT;
  const [kept, held] = await Promise.all([retentionOf(project, actor), disk(now)]);
  return { project, kept, disk: held, examples: examples(project), hidden: redaction(), leftOut: leftOut() };
}
