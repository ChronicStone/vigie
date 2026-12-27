import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { COMMAND_LINE } from "../../server/auth/command-line-name.ts";
import { forgetUnusedAgents } from "../../server/auth/unused-agents.ts";
import { fromStranger } from "../../server/ingest/body.ts";

const NOW = Date.parse("2026-03-10T12:00:00Z");
const HOUR = 3_600_000;

/** The columns the library and Vigie give these tables. */
function accounts() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE oauthClient (id text PRIMARY KEY, clientId text NOT NULL UNIQUE, userId text, createdAt date);
    CREATE TABLE agent_grant (id text PRIMARY KEY, client_id text NOT NULL, revoked_at integer)`);
  const add = (id: string, hoursAgo: number) => db.query("INSERT INTO oauthClient VALUES (?1, ?1, NULL, ?2)").run(id, new Date(NOW - hoursAgo * HOUR).toISOString());
  const left = () => db.query<{ clientId: string }, []>("SELECT clientId FROM oauthClient ORDER BY clientId").all().map(({ clientId }) => clientId);
  return { db, add, left };
}

test("an agent that nobody connected goes after a day, and one that somebody did stays", () => {
  const { db, add, left } = accounts();
  for (const id of [COMMAND_LINE, "connected", "ended", "never"]) add(id, 24 * 40);
  add("asks now", 0.1);
  db.exec("INSERT INTO agent_grant VALUES ('1', 'connected', NULL), ('2', 'ended', 5)");
  expect(forgetUnusedAgents(db, NOW)).toBe(1);
  expect(left()).toEqual([COMMAND_LINE, "asks now", "connected", "ended"].toSorted());
});

test("of thousands that came today, the last ones are kept", () => {
  const { db, add, left } = accounts();
  add(COMMAND_LINE, 0);
  for (let i = 0; i < 1_200; i++) add(`agent ${i}`, 12 - i / 100);
  expect(forgetUnusedAgents(db, NOW)).toBe(200);
  expect([left().includes("agent 199"), left().includes("agent 200"), left().includes(COMMAND_LINE)]).toEqual([false, true, true]);
});

test("what a program says of itself is short", async () => {
  const says = (length: number, path = "/api/auth/oauth2/register") => fromStranger(new Request(`http://vigie.example${path}`, { method: "POST", body: "n".repeat(length) }));
  await expect(says(20_000)).rejects.toThrow("over 16 KB");
  expect((await (await says(5_000)).text()).length).toBe(5_000);
  expect((await (await says(20_000, "/api/auth/sign-in/email")).text()).length).toBe(20_000);
});
