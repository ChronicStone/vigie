import { Database } from "bun:sqlite";
import { join } from "node:path";

/**
 * What the demo leaves out, for its owner has no agent yet, and what the docs show: her account in the shop, which its buttons act with,
 * an agent that Vigie starts, what it did over two issues and an alert, and the change it asks a person for. Vigie does not run meanwhile.
 */
const MINUTE = 60_000;
const [CHANNEL, ISSUES, ALERTS] = ["pictures-agent", "pictures-issues", "pictures-alerts"];

export function withAgent(data: string, now: number) {
  const [people, kept] = [new Database(join(data, "auth.db")), new Database(join(data, "vigie.db"))];
  const add = (table: string, row: Record<string, string | number | null>) => kept.query(`INSERT INTO ${table} (${Object.keys(row).join(", ")}) VALUES (${Object.keys(row).map(() => "?").join(", ")})`).run(...Object.values(row));
  const issue = (title: string) => (kept.query("SELECT fingerprint AS id FROM issues WHERE name = ? LIMIT 1").get(title) as { id: string } | null)?.id ?? title;
  const { environment } = kept.query("SELECT environment FROM approval LIMIT 1").get() as { environment: string };
  people.query("INSERT OR REPLACE INTO account (id, accountId, providerId, userId, accessToken, createdAt, updatedAt) VALUES ('here', 'here', 'app', 'local', 'of-the-pictures', 0, 0)").run();

  kept.query("INSERT INTO channels (id, project_id, kind, name, target, heard_at) SELECT ?, project_id, 't3', 'T3 Code', target, ? FROM channels LIMIT 1").run(CHANNEL, now - 9 * MINUTE);
  const trigger = (id: string, name: string, when: string, only: object) =>
    add("triggers", { project_id: "default", id, name, at_moment: when, only_if: JSON.stringify(only), tells: '["T3 Code"]', limits: '{"aDay":5}', rights: '{"names":false,"requeue":true,"edit":true}', acts_for: "local", since: now, created_by: "Inès Roche", created_at: now - 20 * 24 * 60 * MINUTE });
  trigger(ISSUES, "Fix new issues", "issue.new", { over: 5 });
  trigger(ALERTS, "Look into alerts", "alert.fired", {});

  const session = (id: string, by: string, about: [kind: "issue" | "alert", id: string], ago: number, lasted: number, state: string, says: string, pull?: number) => {
    const at = now - ago * MINUTE;
    add("agent_session", { id, project_id: "default", environment, trigger_id: by, kind: by === ISSUES ? "issue.new" : "alert.fired", about_kind: about[0], about: about[1], channel_id: CHANNEL, agent: "T3 Code", acts_for: "local", created_at: at, sent_at: at, heard_at: at + MINUTE / 2, last_at: at + lasted * MINUTE, ended_at: at + lasted * MINUTE, state, says, pull: pull ?? null, pull_url: pull ? `https://github.com/comptoir-lune/shop/pull/${pull}` : null });
  };
  session("ses_labels", ALERTS, ["alert", "labels-wait"], 14, 6, "needs you", "worker-2 stopped. Parcelo answers, so the parcels can leave from worker-1.");
  session("ses_price", ISSUES, ["issue", issue("The price of a line is missing")], 38, 11, "fix", "A line without a price list falls back on the price of the shop.", 418);
  session("ses_card", ISSUES, ["issue", issue("Card declined is not handled")], 47, 8, "fix", "A refused card says so on the page.", 417);

  kept.query("UPDATE approval SET id = 'requeue', session_id = 'ses_labels', created_at = ?, expires_at = ? WHERE tool = 'jobs.requeue'").run(now - 2 * MINUTE, now + 8 * MINUTE);
  people.close();
  kept.close();
}
