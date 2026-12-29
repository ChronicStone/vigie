process.env.VIGIE_MODE = "server";
process.env.VIGIE_PUBLIC_URL = "https://vigie.example";
process.env.BETTER_AUTH_SECRET = "a-test-secret-a-test-secret-a-test";
import { beforeAll, expect, test } from "bun:test";

/** What someone's own page says of how they come in. */
const { startAccounts, owner } = await import("../support/new-server.ts");
const { auth } = await import("../../server/auth.ts");
const { authDb } = await import("../../server/state/auth-db.ts");
const { youPage } = await import("../../server/api/you-page.ts");

type Actor = Parameters<typeof youPage>[0];
const as = (id: string) => ({ ...owner, id }) as unknown as Actor;
const DAY = 86_400_000;
const { internalAdapter } = await auth.$context;

beforeAll(async () => {
  await startAccounts();
  const person = authDb.query("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?1, ?1, ?1 || '@lune.example', 0, 0, 0)");
  for (const id of ["ada", "chloe", "dan"]) person.run(id);
  const org = authDb.query<{ id: string }, []>("SELECT id FROM org").get()!.id;
  const company = authDb.query("INSERT INTO company_sign_in (id, org_id, name, kind, domains, newcomers, second_factor, enabled, created_at) VALUES (?1, ?2, ?3, 'oidc', ?4, '{\"let\":\"none\"}', 1, ?5, 0)");
  company.run("lune", org, "Lune", '["lune.example","lune.test"]', 1);
  company.run("soleil", org, "Soleil", '["soleil.example"]', 1);
  company.run("closed", org, "Closed", "[]", 0);
  await internalAdapter.createAccount({ userId: "ada", accountId: "ada", providerId: "credential", password: "kept" });
  await internalAdapter.createAccount({ userId: "chloe", accountId: "c", providerId: "lune" });
  await internalAdapter.createAccount({ userId: "dan", accountId: "d", providerId: "app" });
});

test("the companies that are open, with where their people write from, and when theirs was last used", async () => {
  const at = Date.now() - DAY;
  authDb.query("INSERT INTO session (id, token, userId, createdAt, updatedAt, expiresAt, through) VALUES ('s', 's', 'chloe', ?1, ?1, ?2, 'lune')").run(new Date(at).toISOString(), new Date(at + 9 * DAY).toISOString());
  const { companies, password, byServer } = await youPage(as("chloe"));
  expect(companies).toEqual([
    { id: "lune", name: "Lune", domains: ["lune.example", "lune.test"], connected: true, seen: at },
    { id: "soleil", name: "Soleil", domains: ["soleil.example"], connected: false, seen: null },
  ]);
  expect([password, byServer]).toEqual([null, null]);
});

test("the day of a password is that of the one they have now", async () => {
  const before = Date.now();
  expect((await youPage(as("ada"))).password).toEqual({ at: expect.any(Number), isFirst: true });
  authDb.query("UPDATE account SET createdAt = ?1, updatedAt = ?1 WHERE userId = 'ada'").run(new Date(before - 54 * DAY).toISOString());
  expect((await youPage(as("ada"))).password).toEqual({ at: before - 54 * DAY, isFirst: true });
  await internalAdapter.updatePassword("ada", "another");
  const { password } = await youPage(as("ada"));
  expect(password!.isFirst).toBe(false);
  expect(password!.at).toBeGreaterThanOrEqual(before);
});

test("someone who comes in through the company of the server is told so, and that they never used it since", async () => {
  expect((await youPage(as("dan"))).byServer).toEqual({ name: expect.any(String), seen: null });
});
