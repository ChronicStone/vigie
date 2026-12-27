import { config } from "../config.ts";
import { HttpError } from "../lib/http-error.ts";
import { db } from "./db.ts";

/**
 * A job that Vigie does not run and that says so each time it does: a cron line, a backup, a script on another machine.
 * It calls its address, or its Sentry SDK sends check-ins. When it stops, or says it failed, its alert fires.
 */
export type Plan = { every: number } | { cron: string; timezone: string } | null;
export type Heartbeat = {
  id: string; project_id: string; environment: string; name: string; token_hash: string | null;
  every_seconds: number | null; cron: string | null; timezone: string | null; grace_seconds: number; most_seconds: number | null;
  paused: number; state: "waiting" | "up" | "late" | "failed"; since: number | null; last_ping: number | null; expected_at: number | null;
  alert_id: string | null; created_by: string; created_at: number;
};
export type Outcome = "running" | "ok" | "failed" | "missed" | "stuck";
export type Run = { id: number; heartbeat_id: string; run: string | null; at: number; ended: number | null; outcome: Outcome };

/** What its alert reads: 1 while it is late or failed. */
export const DOWN_METRIC = "vigie.heartbeat.down";

const RUNS_KEPT = 500;
/** After so many in a row, one more says nothing new. */
const MOST_MISSED = 100;
/** An SDK with a changing name must not fill the list. */
const MOST_FROM_AN_SDK = 500;
/** A job rarely starts on the second. One that comes this much early is that run, and not one more. */
const EARLY = 30_000;

export const planOf = (beat: Pick<Heartbeat, "every_seconds" | "cron" | "timezone">): Plan => (beat.every_seconds ? { every: beat.every_seconds } : beat.cron ? { cron: beat.cron, timezone: beat.timezone ?? "UTC" } : null);

/** When it should run next. Null when nobody said when it runs. */
export function nextRun(plan: Plan, after: number): number | null {
  if (!plan) return null;
  if ("every" in plan) return after + plan.every * 1000;
  return Bun.cron.parse(plan.cron, after, { tz: plan.timezone })?.getTime() ?? null;
}

export function checkPlan(plan: Plan) {
  if (!plan) return;
  if ("every" in plan) {
    if (!Number.isInteger(plan.every) || plan.every < 60) throw new HttpError(400, "A job can run once a minute at most.");
    return;
  }
  try {
    if (nextRun(plan, Date.now()) !== null) return;
  } catch {
    // The sentence below says both what is wrong and how to write it.
  }
  throw new HttpError(400, `Vigie cannot read "${`${plan.cron} ${plan.timezone}`.slice(0, 100)}". Write a schedule such as 0 3 * * 1-5, and a time zone such as Europe/Lisbon.`);
}

const hash = (secret: string) => new Bun.CryptoHasher("sha256").update(secret).digest("hex");
const newSecret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(18))).toString("base64url");

/** Which alert tells people. It can be changed, made quiet or deleted as any other. */
function addAlert({ id, project_id, environment, name }: Pick<Heartbeat, "id" | "project_id" | "environment" | "name">) {
  if (environment !== config.alertEnvironment) return null;
  const alert = `heartbeat-${id}`;
  const rule = { when: { source: "metric", name: DOWN_METRIC, attributes: { heartbeat: name }, agg: "latest" }, above: 0, window: "5m", condition: `${name} did not run when it should, or failed.` };
  db.query("INSERT INTO alerts (id, project_id, name, family, rule, managed_in) VALUES (?, ?, ?, 'Schedule', ?, 'app')").run(alert, project_id, name, JSON.stringify(rule));
  return alert;
}

export type NewHeartbeat = { project: string; environment: string; name: string; plan: Plan; grace: number; most: number | null };
/** `secret` is shown once, as part of the address the job calls. */
export function createHeartbeat({ project, environment, name, plan, grace, most }: NewHeartbeat, by: string, { address = true, now = Date.now() } = {}) {
  checkPlan(plan);
  const secret = address ? newSecret() : null;
  const id = crypto.randomUUID();
  return db.transaction(() => {
    if (db.query("SELECT 1 FROM heartbeats WHERE project_id = ? AND environment = ? AND name = ?").get(project, environment, name)) throw new HttpError(409, `There is already a heartbeat named ${name} here.`);
    const alert = addAlert({ id, project_id: project, environment, name });
    const [every, cron, timezone] = !plan ? [null, null, null] : "every" in plan ? [plan.every, null, null] : [null, plan.cron, plan.timezone];
    db.query("INSERT INTO heartbeats (id, project_id, environment, name, token_hash, every_seconds, cron, timezone, grace_seconds, most_seconds, alert_id, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(id, project, environment, name, secret && hash(secret), every, cron, timezone, grace, most, alert, by, now);
    return { id, secret };
  }).immediate();
}

/** A new address, when the old one was lost or seen. The old one stops at once. */
export function renewAddress(id: string) {
  const secret = newSecret();
  db.query("UPDATE heartbeats SET token_hash = ? WHERE id = ?").run(hash(secret), id);
  return secret;
}

export function removeHeartbeat({ id, alert_id }: Pick<Heartbeat, "id" | "alert_id">) {
  db.transaction(() => {
    if (alert_id) db.query("DELETE FROM alerts WHERE id = ?").run(alert_id);
    db.query("DELETE FROM heartbeat_runs WHERE heartbeat_id = ?").run(id);
    db.query("DELETE FROM heartbeats WHERE id = ?").run(id);
  })();
}

const set = (beat: Heartbeat, state: Heartbeat["state"], now: number, expected: number | null) =>
  db.query("UPDATE heartbeats SET state = ?, since = ?, expected_at = ? WHERE id = ?").run(state, state === beat.state ? beat.since : now, expected, beat.id);
const add = (beat: Heartbeat, at: number, outcome: Outcome, { ended = null, run = null }: { ended?: number | null; run?: string | null } = {}) =>
  db.query("INSERT INTO heartbeat_runs (heartbeat_id, run, at, ended, outcome) VALUES (?, ?, ?, ?, ?)").run(beat.id, run, at, ended, outcome);

/** The slot after a run that started then. */
const after = (beat: Heartbeat, at: number) => nextRun(planOf(beat), beat.cron ? at + EARLY : at);

export type Said = { what: "start" | "ok" | "failed"; /** As the job names this run. */ run?: string | null; /** In ms, when it says so. */ took?: number | null };
export function heard(beat: Heartbeat, { what, run = null, took = null }: Said, now = Date.now()) {
  db.transaction(() => {
    db.query("UPDATE heartbeats SET last_ping = ? WHERE id = ?").run(now, beat.id);
    if (what === "start") {
      // One that never said it ended, and now runs again.
      if (!run) db.query("UPDATE heartbeat_runs SET outcome = 'stuck' WHERE heartbeat_id = ? AND outcome = 'running' AND run IS NULL").run(beat.id);
      add(beat, now, "running", { run });
      set(beat, beat.state === "waiting" ? "up" : beat.state, now, after(beat, now));
      return;
    }
    const open = run
      ? db.query<Run, [string, string]>("SELECT * FROM heartbeat_runs WHERE heartbeat_id = ? AND run = ? AND outcome IN ('running', 'stuck')").get(beat.id, run)
      : db.query<Run, [string]>("SELECT * FROM heartbeat_runs WHERE heartbeat_id = ? AND outcome = 'running' ORDER BY at DESC LIMIT 1").get(beat.id);
    const started = open?.at ?? now - (took ?? 0);
    if (open) db.query("UPDATE heartbeat_runs SET outcome = ?, ended = ? WHERE id = ?").run(what, now, open.id);
    else add(beat, started, what, { ended: now, run });
    set(beat, what === "ok" ? "up" : "failed", now, after(beat, started));
    db.query("DELETE FROM heartbeat_runs WHERE heartbeat_id = ? AND id <= (SELECT id FROM heartbeat_runs WHERE heartbeat_id = ? ORDER BY id DESC LIMIT 1 OFFSET ?)").run(beat.id, beat.id, RUNS_KEPT);
  })();
}

/** False when the address leads nowhere, or to one that is paused: whoever guesses must not learn which. */
export function heardAt(secret: string, said: Said, now = Date.now()) {
  const beat = db.query<Heartbeat, [string]>("SELECT * FROM heartbeats WHERE token_hash = ? AND paused = 0").get(hash(secret));
  if (!beat) return false;
  heard(beat, said, now);
  return true;
}

/** From an SDK, which names its job, and says when it runs if the app does. The first check-in makes the heartbeat. */
export function heardOf({ project, environment, name, plan, grace, most }: { project: string; environment: string; name: string } & Partial<NewHeartbeat>, said: Said, now = Date.now()) {
  const find = () => db.query<Heartbeat, [string, string, string]>("SELECT * FROM heartbeats WHERE project_id = ? AND environment = ? AND name = ?").get(project, environment, name);
  let beat = find();
  if (!beat) {
    if (db.query<{ n: number }, [string]>("SELECT count(*) AS n FROM heartbeats WHERE project_id = ? AND token_hash IS NULL").get(project)!.n >= MOST_FROM_AN_SDK) return;
    createHeartbeat({ project, environment, name, plan: plan ?? null, grace: grace ?? 60, most: most ?? null }, "Its own code", { address: false, now });
    beat = find()!;
  } else if (plan && beat.token_hash === null && JSON.stringify(planOf(beat)) !== JSON.stringify(plan)) {
    // The code changed its schedule.
    const [every, cron, timezone] = "every" in plan ? [plan.every, null, null] : [null, plan.cron, plan.timezone];
    db.query("UPDATE heartbeats SET every_seconds = ?, cron = ?, timezone = ?, grace_seconds = ?, most_seconds = ? WHERE id = ?").run(every, cron, timezone, grace ?? beat.grace_seconds, most ?? null, beat.id);
    beat = find()!;
  }
  if (!beat.paused) heard(beat, said, now);
}

/**
 * Marks what should have come and did not. `since` is when Vigie started to look: it says nothing about a run that was
 * due while it was itself stopped.
 */
export function lookAtHeartbeats(since: number, now = Date.now()) {
  const beats = db.query<Heartbeat, []>("SELECT * FROM heartbeats WHERE paused = 0").all();
  for (const beat of beats) {
    if (beat.most_seconds) {
      const stuck = db.query("UPDATE heartbeat_runs SET outcome = 'stuck' WHERE heartbeat_id = ? AND outcome = 'running' AND at < ?").run(beat.id, now - beat.most_seconds * 1000);
      if (stuck.changes) {
        set(beat, "failed", now, beat.expected_at);
        beat.state = "failed";
      }
    }
    const grace = beat.grace_seconds * 1000;
    let expected = beat.expected_at;
    let missed = false;
    let room = MOST_MISSED - db.query<{ n: number }, [string, number]>("SELECT count(*) AS n FROM heartbeat_runs WHERE heartbeat_id = ? AND outcome = 'missed' AND at > ?").get(beat.id, beat.last_ping ?? 0)!.n;
    for (let turn = 0; expected !== null && expected + grace < now && turn < RUNS_KEPT; turn++) {
      if (expected + grace >= since) {
        if (room-- > 0) add(beat, expected, "missed");
        missed = true;
      }
      expected = nextRun(planOf(beat), expected);
    }
    // Stopped for so long that every slot was passed over.
    if (expected !== null && expected + grace < now) expected = nextRun(planOf(beat), now);
    if (missed || expected !== beat.expected_at) set(beat, missed ? "late" : beat.state, now, expected);
  }
  return db.query<Heartbeat, []>("SELECT * FROM heartbeats WHERE paused = 0 AND state != 'waiting'").all();
}

type News = { title: string; says: string; recovered: string; times: { label: string; at: number }[] };
/** What to tell people when the alert of a heartbeat fires. Null when the rule is about something else. */
export function heartbeatNews(project: string, environment: string, when: { source: string; name?: string; attributes?: Record<string, string> }): News | null {
  if (when.source !== "metric" || when.name !== DOWN_METRIC || !when.attributes?.heartbeat) return null;
  const beat = db.query<Heartbeat, [string, string, string]>("SELECT * FROM heartbeats WHERE project_id = ? AND environment = ? AND name = ?").get(project, environment, when.attributes.heartbeat);
  if (!beat) return null;
  const last = (outcomes: string) => db.query<Run, [string]>(`SELECT * FROM heartbeat_runs WHERE heartbeat_id = ? AND outcome IN (${outcomes}) ORDER BY id DESC LIMIT 1`).get(beat.id);
  const good = last("'ok'");
  const bad = last("'failed', 'missed', 'stuck'");
  const news = (title: string, says: string, label?: string): News => ({
    title: `${beat.name} ${title}`,
    says: good ? says : `${says} It has had no good run yet.`,
    recovered: `${beat.name} runs again`,
    times: [...(label && bad ? [{ label, at: bad.at }] : []), ...(good ? [{ label: "Last good run", at: good.at }] : [])],
  });
  if (bad?.outcome === "missed") return news("did not run", "Its time came and went, and nothing was heard from it.", "Due");
  if (bad?.outcome === "stuck") return news("did not end", `It started, and ${beat.most_seconds ? `should take ${Math.max(1, Math.round(beat.most_seconds / 60))} min at most` : "started again before it said it was done"}.`, "Started");
  return news("failed", "It said so itself.", "Failed");
}
