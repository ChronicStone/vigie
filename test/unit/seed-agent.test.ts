import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { asCaller } from "../../server/api/caller.ts";
import { type Actor } from "../../server/api/http.ts";
import { triggersPage } from "../../server/api/triggers.ts";
import { FIXED, seedAgent } from "../../server/seed-agent.ts";
import { db } from "../../server/state/db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const DAY = 86_400_000;
const ada: Actor = { ...owner, id: "ada", through: "app" };
beforeAll(async () => void (await startAccounts()));
// What a page reads is read through a connection of its own: a transaction would hide it.
const empty = () => ["alerts", "incidents", "happening", "trigger_look", "agent_session", "triggers", "issues", "approval", "channels"].forEach((table) => db.exec(`DELETE FROM ${table}`));
beforeEach(empty);
afterEach(empty);

const page = (now: number) => asCaller(ada, "default", () => triggersPage(ada, now));

test("the demo says whom an alert told, what an agent did, and what it asks", () => {
  const now = Date.now();
  db.query("INSERT INTO alerts (id, name, family, rule, managed_in) VALUES ('search-slow', 'Search is slow', 'Endpoint', ?, 'app')").run(JSON.stringify({ when: { source: "route-p95" }, above: 800, window: "5m" }));
  db.query("INSERT INTO incidents (alert_id, started, ended, peak) VALUES ('search-slow', ?, ?, 900)").run(now - 5 * DAY, now - 5 * DAY + 60_000);
  for (const [fingerprint, message] of [["a", "429 from Parcelo"], ["b", "Card declined is not handled"]]) db.query("INSERT INTO issues (fingerprint, name, message, service, environment, first_seen, last_seen) VALUES (?, 'Error', ?, 'api', 'DEV', 1, 1)").run(fingerprint!, message!);
  const fill = () => seedAgent({ environment: "DEV", now, vigie: "http://127.0.0.1:1", actsFor: "ada" });
  fill();
  fill();
  db.query("INSERT INTO approval (id, agent_grant_id, user_id, tool, arguments, digest, permission, project_id, environment, summary, created_at, expires_at, session_id, after_issue) VALUES ('one', 'x', 'x', 'jobs.requeue', '{}', 'x', 'tasks:act', 'default', 'DEV', ?, ?, ?, ?, 'a')").run(
    JSON.stringify({ says: "Requeue 2 parcelo.ship jobs: Parcelo answers", items: ["parcelo.ship order_1", "parcelo.ship order_2"] }), now, now + DAY, FIXED,
  );
  const { triggers, sessions, waiting } = page(now);
  const search = triggers.find(({ id }) => id === "alert:search-slow")!;
  expect(search.tells).toEqual(["#shop-ops"]);
  expect(search.days.filter(Boolean)).toHaveLength(1);
  expect(triggers.find(({ limits }) => limits)).toMatchObject({ name: "Many customers", agent: { name: "T3 Code", heard: true } });
  expect(sessions.map(({ result }) => result.word)).toEqual(["Working", "Fix ready"]);
  expect(waiting).toMatchObject([{ says: "Requeue 2 jobs", kind: "parcelo.ship", why: "Parcelo answers", after: "Fix #41" }]);
});
