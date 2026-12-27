/** Somebody lost their phone: an owner turns off their two-factor, and they hear of it. */
import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { setRole } from "../../server/access/grants.ts";
import { welcome } from "../../server/access/people.ts";
import { FOR_THIS_MS, SIGN_IN_AGAIN } from "../../server/access/sessions.ts";
import { accessOfPerson } from "../../server/access/store.ts";
import { EVERYWHERE } from "../../server/access/types.ts";
import type { Actor } from "../../server/api/http.ts";
import { onePerson } from "../../server/api/people-page.ts";
import { saysOf, unreadableSecrets } from "../../server/api/kept-secrets.ts";
import { dropTwoFactor } from "../../server/api/settings.ts";
import { config } from "../../server/config.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { mailbox } from "../support/mailbox.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const smtp = config.smtpUrl;
beforeAll(startAccounts);
beforeEach(() => {
  authDb.exec("DELETE FROM user; DELETE FROM twoFactor");
  db.exec("DELETE FROM audit_event");
  for (const [name, arrival] of [["ada", { as: "first owner" }], ["omar", { as: "stranger", link: "" }], ["lina", { as: "stranger", link: "" }]] as const) {
    authDb.query("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt, twoFactorEnabled) VALUES (?, ?, ?, 0, 0, 0, 1)").run(name, name, `${name}@northwind.example`);
    authDb.query("INSERT INTO twoFactor (id, secret, backupCodes, userId) VALUES (?, 's', 'b', ?)").run(name, name);
    welcome(authDb, name, arrival);
  }
  setRole(authDb, owner, "omar", { role: "admin", on: EVERYWHERE });
});
afterEach(() => { Object.assign(config, { smtpUrl: smtp }); });

/** Signed in that long ago. */
const person = (id: string, ago = 0): Actor => ({ id, name: id, through: "app", access: accessOfPerson(authDb, id), session: { id: "s", from: "password", at: Date.now() - ago } });
const isOn = (id: string) => Boolean(authDb.query<{ n: number }, [string]>("SELECT twoFactorEnabled AS n FROM user WHERE id = ?").get(id)!.n) && authDb.query("SELECT 1 FROM twoFactor WHERE userId = ?").get(id) !== null;
const written = () => db.query<{ actor: string; action: string; target: string }, []>("SELECT actor_name AS actor, action, target_name AS target FROM audit_event").all();

test("an owner turns it off, the person is told, and it is written down", async () => {
  const { mails, server } = mailbox();
  Object.assign(config, { smtpUrl: `smtp://127.0.0.1:${server.port}` });
  expect(onePerson("lina", person("ada")).second).toEqual({ mayDrop: true, tells: true });
  expect(await dropTwoFactor("lina", person("ada"))).toEqual({ told: true });
  server.stop(true);
  expect(["lina", "ada", "omar"].map(isOn)).toEqual([false, true, true]);
  expect(mails).toHaveLength(1);
  expect(mails[0]).toContain("To: lina@northwind.example");
  expect(mails[0]).toContain("ada turned off two-factor for your account in Vigie");
  expect(written()).toEqual([{ actor: "ada", action: "Turned off a person's two-factor", target: "lina@northwind.example" }]);
});

test("without a mail server, or with one that does not answer, whoever did it knows that nobody was told", async () => {
  Object.assign(config, { smtpUrl: "" });
  expect(await dropTwoFactor("lina", person("ada"))).toEqual({ told: false });
  Object.assign(config, { smtpUrl: "smtp://127.0.0.1:1" });
  expect(await dropTwoFactor("omar", person("ada"))).toEqual({ told: false });
  expect(isOn("omar")).toBe(false);
});

test("it takes an owner who has just signed in, and never one's own", async () => {
  await expect(dropTwoFactor("lina", person("ada", FOR_THIS_MS + 1000))).rejects.toThrow(SIGN_IN_AGAIN);
  await expect(dropTwoFactor("lina", person("omar"))).rejects.toThrow("Only an owner");
  await expect(dropTwoFactor("ada", person("ada"))).rejects.toThrow("your own account");
  await expect(dropTwoFactor("nobody", person("ada"))).rejects.toThrow("does not exist");
  expect(onePerson("lina", person("omar")).second.mayDrop).toBe(false);
  expect(onePerson("ada", person("ada")).second.mayDrop).toBe(false);
  expect(["lina", "ada", "omar"].map(isOn)).toEqual([true, true, true]);
  expect(written()).toEqual([]);
  await dropTwoFactor("lina", person("ada"));
  await expect(dropTwoFactor("lina", person("ada"))).rejects.toThrow("off already");
});

test("codes that no longer open are said without whose they are, and an owner who asks is told", async () => {
  const lost = (await unreadableSecrets()).filter(({ kind }) => kind === "codes");
  expect(lost.map(saysOf).join()).toStartWith("The authenticator app of 3 people is off");
  expect(lost.map(saysOf).join()).not.toContain("@");
  expect(lost[0]!.of).toHaveLength(3);
});
