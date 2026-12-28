import { DEFAULT_PROJECT } from "./access/store.ts";
import { sealChannel } from "./lib/seal.ts";
import { db } from "./state/db.ts";
import type { State } from "./triggers/sessions.ts";

/** Whom each alert of the demo shop tells, and an agent that looks at its issues: a month of both. */
const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
export const AGENT = "T3 Code";
const [CHANNEL, TRIGGER] = ["demo-channel-t3-code", "demo-trigger-many-customers"];

/** Those of a page. The ones in code name their channels there. */
const TELLS: Record<string, string[]> = { "search-slow": ["#shop-ops"], "worker-busy": ["On call"], "answers-slow": ["#shop-ops", "On call"], connections: ["#shop-ops", "Tom Vidal"] };

/** The session whose fix is ready: what it stopped may run again after. */
export const FIXED = "demo-session-1";

/** By the message of the issue, the newest first. Without an end it still works. */
type Told = { issue: string; ago: number; took: number; state: State; byHand?: true; pull?: number };
const SESSIONS: Told[] = [
  { issue: "Card declined is not handled", ago: 18 * MINUTE, took: 18, state: "working", byHand: true },
  { issue: "429 from Parcelo", ago: 5 * HOUR, took: 24, state: "fix", pull: 41 },
  { issue: "Receipt template fr-BE is missing", ago: 3 * DAY, took: 6, state: "no fix" },
  { issue: "Unknown VAT number", ago: 8 * DAY, took: 31, state: "fix", pull: 38, byHand: true },
  { issue: "The basket has no count yet", ago: 13 * DAY, took: 47, state: "no cause" },
];

/** The demo again and again gives the same rows. `actsFor` is the person the agent works for. */
export function seedAgent({ environment, now, vigie, actsFor }: { environment: string; now: number; vigie: string; actsFor: string }) {
  for (const table of ["agent_session", "triggers"]) db.query(`DELETE FROM ${table} WHERE id LIKE 'demo-%'`).run();
  // Vigie itself answers for it, and it starts only over something a demo does not have: nobody else hears of this shop.
  db.query("INSERT OR REPLACE INTO channels (id, project_id, kind, name, target, heard_at, allow_private) VALUES (?, ?, 't3', ?, ?, ?, 1)").run(CHANNEL, DEFAULT_PROJECT, AGENT, sealChannel(`${vigie}/health`), now - 18 * MINUTE);
  db.query("INSERT INTO triggers (project_id, id, name, at_moment, only_if, tells, limits, rights, acts_for, since, created_by, created_at) VALUES (?, ?, 'Many customers', 'issue.new', ?, ?, ?, ?, ?, ?, 'Inès Roche', ?)").run(
    DEFAULT_PROJECT, TRIGGER, JSON.stringify({ over: 500 }), JSON.stringify([AGENT]), JSON.stringify({ aDay: 3 }), JSON.stringify({ names: false, requeue: true, edit: false }), actsFor, now - 30 * DAY, now - 30 * DAY,
  );
  for (const [alert, names] of Object.entries(TELLS)) db.query("UPDATE alerts SET rule = json_set(rule, '$.notify', json(?)) WHERE id = ? AND managed_in = 'app'").run(JSON.stringify(names), alert);
  told(environment);
  const issue = db.query<{ fingerprint: string }, [string]>("SELECT fingerprint FROM issues WHERE message = ? ORDER BY last_seen DESC LIMIT 1");
  const add = db.query(`INSERT INTO agent_session (id, project_id, environment, trigger_id, kind, about_kind, about, channel_id, agent, acts_for, created_at, sent_at, heard_at, last_at, ended_at, state, pull, pull_url)
    VALUES (?, ?, ?, ?, 'issue.new', 'issue', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  SESSIONS.forEach(({ issue: message, ago, took, state, byHand, pull }, nth) => {
    const about = issue.get(message)?.fingerprint;
    if (!about) return;
    const at = now - ago;
    const end = at + took * MINUTE;
    add.run(`demo-session-${nth}`, DEFAULT_PROJECT, environment, byHand ? null : TRIGGER, about, CHANNEL, AGENT, actsFor, at, at, at, Math.min(end, now), state === "working" ? null : end, state, pull ?? null, pull ? `https://github.com/comptoir-lune/shop/pull/${pull}` : null);
  });
}

/** Each time an alert fired that names its channels, they heard of it. Settled: nothing is told twice. */
function told(environment: string) {
  const past = db.query<{ alert: string; at: number; peak: number | null }, []>("SELECT i.alert_id AS alert, i.started AS at, i.peak FROM incidents i JOIN alerts a ON a.id = i.alert_id WHERE json_extract(a.rule, '$.notify') IS NOT NULL AND NOT EXISTS (SELECT 1 FROM happening h WHERE h.kind = 'alert.fired' AND h.about = i.alert_id AND h.at = i.started)").all();
  const happened = db.query<{ id: number }, [string, string, string, number, number, number | null, number]>("INSERT INTO happening (project_id, environment, kind, about, at, readable_at, value, settled_at) VALUES (?, ?, 'alert.fired', ?, ?, ?, ?, ?) RETURNING id");
  for (const { alert, at, peak } of past) happened.get(DEFAULT_PROJECT, environment, alert, at, at, peak, at);
  db.exec("INSERT OR IGNORE INTO trigger_look (trigger_id, happening_id, at) SELECT 'alert:' || h.about, h.id, h.at FROM happening h JOIN alerts a ON a.id = h.about WHERE h.kind = 'alert.fired' AND h.settled_at IS NOT NULL AND json_extract(a.rule, '$.notify') IS NOT NULL");
}
