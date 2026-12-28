import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { peoplePage } from "../../server/api/people-page.ts";
import { asCaller } from "../../server/api/caller.ts";
import { type Actor } from "../../server/api/http.ts";
import { seedPeople } from "../../server/seed-people.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const ada: Actor = { ...owner, id: "ada", through: "app" };
beforeAll(async () => void (await startAccounts()));
// Every unit test shares one database: this one empties it, fills it, and puts it back.
beforeEach(() => {
  for (const one of [authDb, db]) one.exec("BEGIN");
  authDb.exec("DELETE FROM access_grant; DELETE FROM session; DELETE FROM token; DELETE FROM user");
});
afterEach(() => [authDb, db].forEach((one) => one.exec("ROLLBACK")));

test("the shop has its people, once however often the demo is filled again, and their owner stays one", async () => {
  await seedPeople({ environment: "PRD", vigie: "http://127.0.0.1:1" });
  await seedPeople({ environment: "PRD", vigie: "http://127.0.0.1:1" });
  const { people, invited } = asCaller(ada, "default", () => peoplePage(ada));
  expect(people).toHaveLength(9);
  expect(invited).toHaveLength(1);
  expect(authDb.query("SELECT g.role_id AS role FROM access_grant g JOIN user u ON u.id = g.user_id WHERE u.name = 'Inès Roche'").all()).toEqual([{ role: "owner" }]);
  expect(authDb.query("SELECT DISTINCT environments FROM token WHERE environments IS NOT NULL").all()).toEqual([{ environments: '["PRD"]' }]);
  expect(db.query("SELECT name FROM channels WHERE id LIKE 'demo-%' ORDER BY name").all()).toEqual([{ name: "#shop-ops" }, { name: "On call" }, { name: "T3 Code" }, { name: "Tom Vidal" }]);
});

test("a Vigie where someone works is left as it is", async () => {
  authDb.query("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES ('ada', 'Ada', 'ada@fabrikam.example', 1, '2026-01-01', '2026-01-01')").run();
  await seedPeople();
  expect(authDb.query("SELECT name FROM user").all()).toEqual([{ name: "Ada" }]);
});
