import { beforeAll, beforeEach, expect, test } from "bun:test";
import { recoverOwner } from "../../server/api/recover.ts";
import { setDisabled, welcome } from "../../server/access/people.ts";
import { owners, policyOf } from "../../server/access/store.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { owner, startAccounts } from "../support/new-server.ts";

/** Commands on the server, for the day no owner gets in. */
beforeAll(startAccounts);
beforeEach(() => {
  authDb.exec("DELETE FROM user; DELETE FROM invite");
  policy("any");
  for (const [name, arrival] of [["ada", { as: "first owner" }], ["omar", { as: "stranger", link: "" }]] as const) {
    authDb.query("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt, twoFactorEnabled) VALUES (?, ?, ?, 0, 0, 0, 0)").run(name, name, `${name}@northwind.example`);
    welcome(authDb, name, arrival);
  }
});
const policy = (signIn: string) => authDb.query("UPDATE org SET policy = json_set(policy, '$.signIn', ?)").run(signIn);

test("the only owner needs no name, and someone else becomes one", async () => {
  expect(await recoverOwner({})).toMatchObject({ email: "ada@northwind.example", url: expect.stringContaining("/login?reset="), did: [] });
  expect((await recoverOwner({ email: " Omar@northwind.example" })).did).toEqual(["They are an owner now"]);
  expect(owners(authDb).toSorted()).toEqual(["ada", "omar"]);
  await expect(recoverOwner({})).rejects.toThrow("ada@northwind.example, omar@northwind.example");
  await expect(recoverOwner({ email: "omar" })).rejects.toThrow("not an e-mail address");
});

test("someone who was turned off comes back", async () => {
  setDisabled(authDb, owner, "omar", true);
  expect((await recoverOwner({ email: "omar@northwind.example" })).did).toEqual(["Their account is on again", "They are an owner now"]);
});

test("when only the company may sign people in, it says so before it changes anything", async () => {
  policy("company-only");
  await expect(recoverOwner({ email: "omar@northwind.example" })).rejects.toThrow("--allow-passwords");
  await expect(recoverOwner({ email: "new@northwind.example" })).rejects.toThrow("--allow-passwords");
  expect(owners(authDb)).toEqual(["ada"]);
  expect((await recoverOwner({ email: "omar@northwind.example", allowPasswords: true })).did[0]).toContain("Passwords are allowed again");
  expect(policyOf(authDb).signIn).toBe("any");
});

test("a lost second factor is dropped only when asked", async () => {
  authDb.query("UPDATE user SET twoFactorEnabled = 1 WHERE id = 'ada'").run();
  authDb.query("INSERT INTO twoFactor (id, secret, backupCodes, userId) VALUES ('t', 's', 'b', 'ada')").run();
  const enabled = () => authDb.query("SELECT twoFactorEnabled AS on_ FROM user WHERE id = 'ada'").get();
  await recoverOwner({});
  expect(enabled()).toEqual({ on_: 1 });
  await recoverOwner({ dropTwoFactor: true });
  expect(enabled()).toEqual({ on_: 0 });
  expect(authDb.query("SELECT * FROM twoFactor").all()).toEqual([]);
});
