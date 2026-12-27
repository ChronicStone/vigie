import { config } from "./config.ts";
import { db } from "./state/db.ts";
import { createHeartbeat, nextRun, planOf, type Heartbeat, type NewHeartbeat, type Outcome } from "./state/heartbeats.ts";

const MINUTE = 60_000;
const DAY = 86_400_000;

const MARKED = [
  { kind: "migration", title: "Orders moved to the new table", ago: 6 * DAY + 9 * 3_600_000, lasted: 22 * MINUTE, by: "Salomé Kern" },
  { kind: "campaign", title: "Winter lamps, 20% off", ago: 4 * DAY, lasted: 3 * DAY, by: "Inès Roche" },
  { kind: "note", title: "Tallio moved to new servers", ago: 11 * DAY, lasted: null, by: "Tom Vidal" },
  { kind: "campaign", title: "Newsletter to 41,000 people", ago: 26 * 3_600_000, lasted: null, by: "Inès Roche" },
] as const;

type Beat = Pick<NewHeartbeat, "name" | "plan" | "grace" | "most"> & { took: number; bad: Record<number, Outcome>; runs: number };
/** Jobs that run on a machine Vigie does not see. `bad` counts back from the last run. */
const BEATS: Beat[] = [
  { name: "Nightly backup", plan: { cron: "30 2 * * *", timezone: "Europe/Lisbon" }, grace: 900, most: 3_600, took: 11 * MINUTE, bad: { 9: "missed" }, runs: 28 },
  { name: "Stock file sent", plan: { cron: "0 6 * * 1-5", timezone: "Europe/Lisbon" }, grace: 1_800, most: 600, took: 40_000, bad: { 2: "failed", 14: "failed" }, runs: 20 },
  { name: "Certificates renewed", plan: { cron: "0 4 * * 0", timezone: "UTC" }, grace: 7_200, most: null, took: 8_000, bad: {}, runs: 4 },
];

/** The demo's markers and heartbeats, each once: a demo can be filled again after one of the two was emptied. */
export function seedSending(environment: string, now: number) {
  if (!db.query("SELECT 1 FROM markers").get()) seedMarkers(environment, now);
  if (!db.query("SELECT 1 FROM heartbeats").get()) seedHeartbeats(environment, now);
}

function seedMarkers(environment: string, now: number) {
  const mark = db.query("INSERT INTO markers (id, environment, kind, title, at, until, author, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)");
  for (const { kind, title, ago, lasted, by } of MARKED) mark.run(crypto.randomUUID(), environment, kind, title, now - ago, lasted && now - ago + lasted, by, by, now - ago);
}

function seedHeartbeats(environment: string, now: number) {
  const ran = db.query("INSERT INTO heartbeat_runs (heartbeat_id, at, ended, outcome) VALUES (?, ?, ?, ?)");
  for (const { took, bad, runs, ...beat } of BEATS) {
    const { id } = createHeartbeat({ project: "default", environment, ...beat }, "Salomé Kern", { now: now - 40 * DAY });
    const slots: number[] = [];
    const plan = planOf(db.query<Heartbeat, [string]>("SELECT * FROM heartbeats WHERE id = ?").get(id)!);
    for (let at = nextRun(plan, now - 40 * DAY); at !== null && at < now; at = nextRun(plan, at)) slots.push(at);
    const kept = slots.slice(-runs);
    for (const [index, at] of kept.entries()) {
      const outcome = bad[kept.length - 1 - index] ?? "ok";
      ran.run(id, at, outcome === "missed" ? null : at + Math.round(took * (0.8 + ((index * 7) % 10) / 25)), outcome);
    }
    db.query("UPDATE heartbeats SET state = 'up', since = ?, last_ping = ?, expected_at = ? WHERE id = ?").run(kept.at(-1)!, kept.at(-1)!, nextRun(plan, now), id);
  }
  if (environment === config.alertEnvironment) createHeartbeat({ project: "default", environment, name: "Photos resized", plan: { every: 86_400 }, grace: 3_600, most: null }, "Tom Vidal", { now });
}
