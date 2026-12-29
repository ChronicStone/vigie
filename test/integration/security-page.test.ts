process.env.VIGIE_MODE = "server";
process.env.VIGIE_PUBLIC_URL = "https://vigie.example";
process.env.BETTER_AUTH_SECRET = "a-test-secret-a-test-secret-a-test";
import { beforeAll, expect, test } from "bun:test";

/** What the page of Security says of who comes in, of the second factor, and of what ends first. */
const { startAccounts, owner } = await import("../support/new-server.ts");
const { authDb } = await import("../../server/state/auth-db.ts");
const { db } = await import("../../server/state/db.ts");
const { securityPage, withoutSecondFactor } = await import("../../server/api/security-page.ts");
const { personAccess } = await import("../../server/access/can.ts");

const DAY = 86_400_000;
const NOW = Date.now();
type Actor = Parameters<typeof securityPage>[0];
const ada = owner as unknown as Actor;
/** They set how people sign in, and read nothing else. */
const guard: Actor = { ...ada, id: "noor", name: "Noor", access: personAccess({ userId: "noor" }, [{ project: null, environments: null, permissions: new Set(["sign-in:manage"]) }]) };
const rule = (twoFactor: string) => authDb.query("UPDATE org SET policy = json_set(policy, '$.twoFactor', ?)").run(twoFactor);

beforeAll(async () => {
  await startAccounts();
  const person = authDb.query("INSERT INTO user (id, name, email, emailVerified, twoFactorEnabled, createdAt, updatedAt) VALUES (?1, ?2, ?1 || '@lune.example', 0, ?3, 0, 0)");
  for (const [id, name, has] of [["ada", "Ada", 1], ["bram", "Bram", 0], ["chloe", "Chloé", 0], ["dan", "Dan", 0], ["eli", "Eli", 1]] as const) person.run(id, name, has);
  const org = authDb.query<{ id: string }, []>("SELECT id FROM org").get()!.id;
  // Dan has an account and still asks to come in, Eli had access and is turned off: nothing here is about them.
  authDb.query("INSERT INTO member (user_id, disabled_at, disabled_by) VALUES ('eli', 1, 'ada')").run();
  for (const [id, role] of [["ada", "owner"], ["bram", "viewer"], ["chloe", "viewer"], ["eli", "viewer"]]) authDb.query("INSERT INTO access_grant (id, org_id, user_id, role_id, source, created_at) VALUES (?1 || ' ' || ?2, ?3, ?1, ?2, 'manual', 0)").run(id!, role!, org);
  authDb.query("INSERT INTO company_sign_in (id, org_id, name, kind, domains, newcomers, second_factor, enabled, created_at) VALUES ('lune', ?, 'Lune', 'oidc', '[\"lune.example\"]', '{\"let\":\"none\"}', 1, 1, 0)").run(org);
  authDb.exec("INSERT INTO account (id, accountId, providerId, userId, createdAt, updatedAt) VALUES ('1', '1', 'lune', 'chloe', 0, 0), ('2', '2', 'credential', 'bram', 0, 0), ('3', '3', 'credential', 'dan', 0, 0), ('4', '4', 'credential', 'eli', 0, 0), ('5', '5', 'lune', 'dan', 0, 0), ('6', '6', 'lune', 'eli', 0, 0)");
  const session = authDb.query("INSERT INTO session (id, token, userId, createdAt, updatedAt, expiresAt) VALUES (?1, ?1, ?2, ?3, ?3, ?4)");
  const iso = (at: number) => new Date(at).toISOString();
  for (const [id, days] of [["late", 20], ["soon", 1], ["ended", -1], ["third", 3], ["second", 2], ["fourth", 4]] as const) session.run(id, "ada", iso(NOW - 10 * DAY), iso(NOW + days * DAY));
  for (const who of ["dan", "eli"]) session.run(who, who, iso(NOW - DAY), iso(NOW + DAY / 2));
  authDb.query("INSERT INTO agent_grant (id, user_id, client_id, client_name, permissions, projects, created_at, expires_at) VALUES ('g', 'ada', 'c', 'Assistant', '[]', '[]', ?, ?)").run(NOW - DAY, NOW + DAY);
});

test("who comes in through each way", async () => {
  const { companies, password } = await securityPage(ada, NOW);
  expect(companies.map(({ who }) => who)).toEqual([[{ id: "chloe", name: "Chloé" }]]);
  expect(password).toEqual([{ id: "bram", name: "Bram" }]);
});

test("who asks to come in and who is turned off are counted in no block", async () => {
  rule("optional");
  const { companies, password, secondFactors, doors } = await securityPage(ada, NOW);
  const named = [...companies.flatMap(({ who }) => who), ...password, ...secondFactors, ...doors.sessions.next].map(({ name }) => name);
  expect(new Set(named)).toEqual(new Set(["Ada", "Bram", "Chloé"]));
  // Once they are let in, or turned on again, they are in every one of them.
  const org = authDb.query<{ id: string }, []>("SELECT id FROM org").get()!.id;
  authDb.query("INSERT INTO access_grant (id, org_id, user_id, role_id, source, created_at) VALUES ('dan now', ?, 'dan', 'viewer', 'manual', 0)").run(org);
  authDb.exec("UPDATE member SET disabled_at = NULL WHERE user_id = 'eli'");
  const all = await securityPage(ada, NOW);
  authDb.exec("DELETE FROM access_grant WHERE id = 'dan now'; UPDATE member SET disabled_at = 1 WHERE user_id = 'eli'");
  expect([all.password.length, all.companies[0]!.who.length, all.secondFactors.length, all.doors.sessions.n]).toEqual([3, 3, 5, doors.sessions.n + 2]);
});

test("a second factor is theirs or that of their company, and is asked of those the rule is about", async () => {
  const having = async () => (await securityPage(ada, NOW)).secondFactors.map(({ id, has }) => [id, has]);
  rule("everyone");
  expect(await having()).toEqual([["ada", true], ["chloe", true], ["bram", false]]);
  expect(withoutSecondFactor().map(({ id }) => id)).toEqual(["bram"]);
  rule("admins");
  expect(await having()).toEqual([["ada", true]]);
  // Nobody is late without a rule, and who has one is still said.
  rule("optional");
  expect(await having()).toHaveLength(3);
  expect(withoutSecondFactor()).toEqual([]);
});

test("of all that opens a door, the four that end first", async () => {
  const { doors } = await securityPage(ada, NOW);
  expect(doors.sessions.n).toBe(5);
  expect(doors.sessions.next.map(({ id }) => id)).toEqual(["soon", "second", "third", "fourth"]);
  expect(doors.sessions.next[0]).toEqual({ id: "soon", name: "Ada", from: NOW - 10 * DAY, to: NOW + DAY });
  expect(doors.agents).toEqual({ n: 1, next: [{ id: "g", name: "Assistant", from: NOW - DAY, to: NOW + DAY }] });
});

test("a key without an end comes after those that have one", async () => {
  const account = authDb.query<{ id: string }, []>("SELECT id FROM service_account").get()?.id ?? "sa";
  authDb.query("INSERT OR IGNORE INTO service_account (id, org_id, name, created_at) SELECT ?, id, 'app', 0 FROM org").run(account);
  authDb.exec("DELETE FROM token");
  const key = authDb.query("INSERT INTO token (id, service_account_id, name, prefix, hash, permissions, created_at, expires_at, revoked_at) VALUES (?1, ?2, ?1, 'vk_', ?1, '[]', 0, ?3, ?4)");
  key.run("never", account, null, null);
  key.run("one", account, NOW + DAY, null);
  key.run("stopped", account, NOW + DAY, NOW - 1);
  expect((await securityPage(ada, NOW)).doors.keys).toEqual({ n: 2, next: [{ id: "one", name: "one", from: 0, to: NOW + DAY }, { id: "never", name: "never", from: 0, to: null }] });
});

test("someone who only sets how people sign in learns how many there are, and no name of what they may not see", async () => {
  const cols = "id, project_id, environment, kind, title, query, from_at, to_at, audience, shows_people, bytes, owner, created_by, created_at, expires_at";
  db.query(`INSERT INTO snapshots (${cols}) VALUES ('c', 'default', 'production', 'issue', 'A page of theirs', '{}', 0, 0, 'team', 0, 0, 'ada', 'Ada', 0, ?)`).run(NOW + DAY);
  expect((await securityPage(ada, NOW)).doors.copies.next.map(({ name }) => name)).toEqual(["A page of theirs"]);
  const { doors } = await securityPage(guard, NOW);
  expect([doors.copies, doors.agents, doors.keys]).toEqual([{ n: 1, next: [] }, { n: 1, next: [] }, { n: 2, next: [] }]);
});
