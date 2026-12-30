import { z } from "zod";
import { config } from "../config.ts";
import { audit } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { createHeartbeat, type Heartbeat, type Outcome, planOf, removeHeartbeat, renewAddress, type Run } from "../state/heartbeats.ts";
import { readable } from "../state/readable.ts";
import { type Actor } from "./http.ts";
import { toChange, toCreate } from "./place.ts";

const HOUR = 3_600;
export const heartbeatIn = z.object({
  name: z.string().trim().min(1, "A heartbeat needs a name.").max(120),
  environment: z.string().max(50),
  /** Seconds between two runs, or a clock. Null: only its failures count. */
  plan: z.union([z.object({ every: z.number() }), z.object({ cron: z.string().trim().max(100), timezone: z.string().max(60) })]).nullable(),
  /** How long it may be late before people are told, in seconds. */
  grace: z.number().int().min(0).max(30 * 24 * HOUR).default(300),
  /** How long one run may take, in seconds. It counts only when the job also says that it starts. */
  most: z.number().int().min(1).max(30 * 24 * HOUR).nullable().default(null),
});

/** The one line to add to the job. The address is a secret: whoever has it can say the job ran. */
const addressOf = (secret: string) => `${config.publicUrl.replace(/\/$/, "")}/hb/${secret}`;
const target = ({ id, name }: Pick<Heartbeat, "id" | "name">) => ({ type: "heartbeat", id, name });
const placeOf = ({ project_id: project, environment }: Heartbeat) => ({ project, environment });

export function addHeartbeat(sent: z.input<typeof heartbeatIn>, actor: Actor) {
  const beat = heartbeatIn.parse(sent);
  const project = toCreate(actor, "alerts:write", "heartbeats", beat.environment);
  const { id, secret } = createHeartbeat({ project, ...beat }, actor.name);
  audit(actor, "Added a heartbeat", { target: target({ id, name: beat.name }), permission: "alerts:write", at: { project, environment: beat.environment } });
  return { id, address: addressOf(secret!) };
}

export function pauseHeartbeat({ id, paused }: { id: string; paused: boolean }, actor: Actor) {
  const beat = toChange<Heartbeat>(actor, "alerts:write", "heartbeats", id);
  // Nothing was expected while it was paused, so it waits for its next run as if it were new.
  db.query("UPDATE heartbeats SET paused = ?, state = 'waiting', since = NULL, expected_at = NULL WHERE id = ?").run(paused ? 1 : 0, id);
  audit(actor, paused ? "Paused a heartbeat" : "Resumed a heartbeat", { target: target(beat), permission: "alerts:write", at: placeOf(beat) });
  return { ok: true };
}

export function renewHeartbeat({ id }: { id: string }, actor: Actor) {
  const beat = toChange<Heartbeat>(actor, "alerts:write", "heartbeats", id);
  const address = addressOf(renewAddress(id));
  audit(actor, "Gave a heartbeat a new address", { target: target(beat), permission: "alerts:write", at: placeOf(beat) });
  return { address };
}

export function dropHeartbeat({ id }: { id: string }, actor: Actor) {
  const beat = toChange<Heartbeat>(actor, "alerts:write", "heartbeats", id);
  removeHeartbeat(beat);
  audit(actor, "Deleted a heartbeat", { target: target(beat), permission: "alerts:write", at: placeOf(beat) });
  return { ok: true };
}

const SHOWN = 30;
const STRIP: Record<Outcome, "ok" | "bad" | "skip"> = { ok: "ok", failed: "bad", missed: "bad", stuck: "bad", running: "skip" };
const every = (seconds: number) => (seconds % 86_400 === 0 ? `${seconds / 86_400}d` : seconds % HOUR === 0 ? `${seconds / HOUR}h` : `${Math.round(seconds / 60)}m`);

/** One run, as a drawing of the last ones takes it. */
export const drawnRun = ({ at, took, outcome }: { at: number; took: number | null; outcome: string }) => ({ id: "", at, took: took ?? (outcome === "missed" ? null : undefined), bad: outcome === "failed" || outcome === "stuck", missed: outcome === "missed" });
/** Every heartbeat of an environment with its last runs, those in trouble first. */
export function heartbeats({ env }: { env: string }) {
  const beats = readable().query<Heartbeat, [string]>("SELECT * FROM heartbeats WHERE environment = ? ORDER BY state IN ('late', 'failed') DESC, name").all(env);
  const runsOf = readable().query<Run, [string]>(`SELECT * FROM heartbeat_runs WHERE heartbeat_id = ? ORDER BY id DESC LIMIT ${SHOWN}`);
  return beats.map((beat) => {
    const runs = runsOf.all(beat.id).toReversed();
    const ended = runs.filter(({ outcome }) => outcome !== "running");
    const good = ended.findLastIndex(({ outcome }) => outcome === "ok");
    const plan = planOf(beat);
    return {
      id: beat.id, name: beat.name, state: beat.paused ? ("paused" as const) : beat.state, since: beat.since, next: beat.paused ? null : beat.expected_at,
      clock: !plan ? "" : "every" in plan ? `every ${every(plan.every)}` : `${plan.cron}, ${plan.timezone}`, plan, grace: beat.grace_seconds, most: beat.most_seconds,
      last: beat.last_ping, bad: ended.length - 1 - good, alert: beat.alert_id, /** Its Sentry SDK sends it, so there is no address to call. */ fromSdk: beat.token_hash === null,
      runs: runs.map(({ at, ended, outcome }) => ({ at, took: outcome !== "missed" && ended !== null && ended > at ? ended - at : null, outcome })),
    };
  });
}
export type HeartbeatRow = ReturnType<typeof heartbeats>[number];

/** The last runs of the one an alert watches. */
export const runsWatched = (alert: string) => readable().query<Run, [string]>("SELECT heartbeat_runs.* FROM heartbeat_runs JOIN heartbeats ON heartbeats.id = heartbeat_id WHERE alert_id = ? AND outcome != 'running' ORDER BY heartbeat_runs.id DESC LIMIT 14").all(alert).toReversed().map(({ at, ended, outcome }) => drawnRun({ at, took: ended === null ? null : ended - at, outcome }));

/** The same, as the rows of Schedules, where they are shown beside the jobs that report themselves. */
export const heartbeatSchedules = (env: string) =>
  heartbeats({ env }).map(({ id, name, state, next, clock, last, bad, runs }) => ({
    kind: name, clock, switch: "", switchOn: state !== "paused", next, last: last ?? 0, strip: runs.map(({ outcome }) => STRIP[outcome]), inRow: bad,
    lastOutcome: state === "failed" ? "failed" : (runs.at(-1)?.outcome === "ok" ? "succeeded" : ""), heartbeat: id,
  }));
