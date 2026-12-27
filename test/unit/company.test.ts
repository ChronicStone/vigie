import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { can } from "../../server/access/can.ts";
import { addCompany, changeCompany, companyNamed, decide, matchPerson, matchSelf, noteProof, openCompany, PROOF_MS, provenCompanies, removeCompany, welcomeGift } from "../../server/access/company.ts";
import { setRole } from "../../server/access/grants.ts";
import { invite, setDisabled, welcome } from "../../server/access/people.ts";
import { bestWayOf, mayComeThrough, setPolicy, twoFactorBy } from "../../server/access/policy.ts";
import { endOtherSessions, endSession, justSignedIn, sessionsOf, SIGN_IN_AGAIN } from "../../server/access/sessions.ts";
import { DEFAULT_PROJECT, policyOf } from "../../server/access/store.ts";
import { upgradedServer } from "../support/v1-server.ts";

const okta = { kind: "oidc", issuer: "https://login.northwind.example", clientId: "vigie" } as const;
const production = { project: DEFAULT_PROJECT, environment: "PRD" };

let server: Awaited<ReturnType<typeof upgradedServer>>;
beforeEach(async () => {
  spyOn(console, "warn").mockImplementation(() => {});
  // better-auth adds this column itself, from `auth.ts`.
  server = await upgradedServer((auth) => auth.exec("ALTER TABLE session ADD COLUMN through TEXT; DELETE FROM session"));
});
afterEach(() => server[Symbol.dispose]());

/** A company sign-in that works, open unless said otherwise. */
function northwind({ open = true } = {}) {
  const { auth, as, idOf } = server;
  const { id } = addCompany(auth, as("ada"), { name: "Northwind", kind: "oidc", domains: ["Northwind.example "] });
  changeCompany(auth, as("ada"), id, { settings: okta, secret: "sealed" });
  if (open) {
    noteProof(auth, id, idOf("ada"));
    openCompany(auth, as("ada"), id, true);
  }
  return id;
}
const sent = (id: string, email: string, account = email) => decide(server.auth, companyNamed(server.auth, id), { account, email });
const connect = (id: string, user: string, account: string) => server.auth.query("INSERT INTO account (id, accountId, providerId, userId, createdAt, updatedAt) VALUES (?, ?, ?, ?, 0, 0)").run(crypto.randomUUID(), account, id, user);
const session = (user: string, through: string, { minutesOld = 0 } = {}) => {
  const id = crypto.randomUUID();
  const at = new Date(Date.now() - minutesOld * 60_000).toISOString();
  server.auth.query("INSERT INTO session (id, userId, token, through, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, ?, ?, ?, ?)").run(id, user, id, through, new Date(Date.now() + 14 * 86_400_000).toISOString(), at, at);
  return id;
};
const sessionIds = (user: string) => sessionsOf(server.auth, user, undefined).map(({ id }) => id).sort();
const twoFactorOn = (user: string) => server.auth.query("UPDATE user SET twoFactorEnabled = 1 WHERE id = ?").run(user);

describe("setting up a company sign-in", () => {
  test("only whoever manages sign-in may, and its id never changes", () => {
    const { auth, as } = server;
    expect(() => addCompany(auth, as("mina"), { name: "Northwind", kind: "oidc", domains: ["northwind.example"] })).toThrow("Set up company sign-in");
    const id = northwind();
    expect(id).toBe("northwind");
    expect(addCompany(auth, as("ada"), { name: "Northwind", kind: "saml", domains: ["northwind.example"] }).id).toBe("northwind-2");
    expect(changeCompany(auth, as("ada"), id, { name: "Northwind Traders" }).after).toMatchObject({ id, name: "Northwind Traders", domains: ["northwind.example"] });
  });

  test("a name that means something else already gets another id", () => {
    expect(addCompany(server.auth, server.as("ada"), { name: "App", kind: "oidc", domains: ["northwind.example"] }).id).toBe("app-2");
  });

  test("says what is wrong with a domain", () => {
    const add = (domains: string[]) => () => addCompany(server.auth, server.as("ada"), { name: "Northwind", kind: "oidc", domains });
    expect(add(["northwind"])).toThrow('"northwind" is not an e-mail domain');
    expect(add([" "])).toThrow("Say which e-mail domains");
  });

  test("opens once an owner came back from it, and not after its settings change", () => {
    const { auth, as, idOf } = server;
    const id = northwind({ open: false });
    expect(() => openCompany(auth, as("ada"), id, true)).toThrow("Try it first");
    noteProof(auth, id, idOf("vera"));
    expect(() => openCompany(auth, as("ada"), id, true)).toThrow("Try it first");
    noteProof(auth, id, idOf("ada"));
    changeCompany(auth, as("ada"), id, { settings: { ...okta, clientId: "another" } });
    expect(() => openCompany(auth, as("ada"), id, true)).toThrow("Try it first");
    noteProof(auth, id, idOf("ada"));
    changeCompany(auth, as("ada"), id, { name: "Northwind Traders" });
    openCompany(auth, as("ada"), id, true);
    expect(provenCompanies(auth).map((company) => company.id)).toEqual([id]);
    auth.query("UPDATE company_sign_in SET proven_at = ?").run(Date.now() - PROOF_MS);
    expect(provenCompanies(auth)).toEqual([]);
  });

  describe("changing whom it trusts, while it is open", () => {
    const elsewhere = { ...okta, issuer: "https://login.elsewhere.example" };
    const linked = (id: string) => server.auth.query<{ userId: string }, [string]>("SELECT userId FROM account WHERE providerId = ?").all(id).map(({ userId }) => userId).sort();

    test.each([
      ["another provider", { settings: elsewhere }],
      ["another client", { settings: { ...okta, clientId: "another" } }],
      ["another secret", { secret: "sealed again" }],
      ["another domain", { domains: ["northwind.example", "elsewhere.example"] }],
    ])("%s closes it until an owner came back from it", (_, change) => {
      const { auth, as, idOf } = server;
      const id = northwind();
      expect(changeCompany(auth, as("ada"), id, change).after).toMatchObject({ enabled: false, provenAt: null });
      expect(sent(id, "new@northwind.example")).toMatchObject({ action: "reject", code: "not_open" });
      expect(() => openCompany(auth, as("ada"), id, true)).toThrow("Try it first");
      noteProof(auth, id, idOf("ada"));
      openCompany(auth, as("ada"), id, true);
      expect(companyNamed(auth, id).enabled).toBe(true);
    });

    test("the rest of its settings leave it open", () => {
      const { auth, as } = server;
      const id = northwind();
      expect(changeCompany(auth, as("ada"), id, { name: "Northwind Traders", settings: { ...okta }, secondFactor: true, newcomers: { let: "everyone" } }).after).toMatchObject({ enabled: true });
    });

    test("another provider says nothing about who the last one sent, an owner least of all", () => {
      const { auth, as, idOf } = server;
      const id = northwind();
      connect(id, idOf("ada"), "a-1");
      connect(id, idOf("vera"), "v-1");
      matchPerson(auth, as("ada"), id, idOf("mina"), "mina@northwind.example");
      changeCompany(auth, as("ada"), id, { settings: { ...okta, clientId: "another" } });
      expect(linked(id)).toEqual([idOf("ada"), idOf("vera")].sort());
      changeCompany(auth, as("ada"), id, { settings: elsewhere });
      expect(linked(id)).toEqual([]);
      expect(sent(id, "ada@northwind.example", "a-1")).toMatchObject({ action: "reject", code: "not_open" });
      expect(auth.query("SELECT 1 FROM company_match WHERE company_id = ?").get(id)).toBeNull();
    });

    test("a new SAML certificate keeps people, but an owner says again which account is theirs", () => {
      const { auth, as, idOf } = server;
      const { id } = addCompany(auth, as("ada"), { name: "Contoso", kind: "saml", domains: ["contoso.example"] });
      const metadata = (entity: string, certificate: string) => ({ settings: { kind: "saml", metadata: `<EntityDescriptor entityID="${entity}"><X509Certificate>${certificate}</X509Certificate></EntityDescriptor>` } }) as const;
      changeCompany(auth, as("ada"), id, metadata("https://contoso.example", "one"));
      noteProof(auth, id, idOf("ada"));
      openCompany(auth, as("ada"), id, true);
      connect(id, idOf("ada"), "a-1");
      connect(id, idOf("vera"), "v-1");
      expect(changeCompany(auth, as("ada"), id, metadata("https://contoso.example", "two")).after.enabled).toBe(false);
      expect(linked(id)).toEqual([idOf("vera")]);
      changeCompany(auth, as("ada"), id, metadata("https://elsewhere.example", "two"));
      expect(linked(id)).toEqual([]);
    });

    test("is refused while everyone signs in through it", () => {
      const { auth, as } = server;
      const id = northwind();
      auth.query("UPDATE org SET policy = json_set(policy, '$.signIn', 'company-only')").run();
      expect(() => changeCompany(auth, as("ada"), id, { settings: elsewhere })).toThrow("Allow other ways to sign in first");
      expect(companyNamed(auth, id)).toMatchObject({ enabled: true, settings: okta });
      expect(changeCompany(auth, as("ada"), id, { name: "Northwind Traders" }).after.enabled).toBe(true);
    });
  });

  test("removing it ends what came through it and leaves the people", () => {
    const { auth, as, idOf } = server;
    const id = northwind();
    connect(id, idOf("vera"), "v-1");
    session(idOf("vera"), id);
    const own = session(idOf("vera"), "password");
    removeCompany(auth, as("ada"), id);
    expect(sessionIds(idOf("vera"))).toEqual([own]);
    expect(auth.query("SELECT 1 FROM account WHERE providerId = ?").get(id)).toBeNull();
  });
});

describe("who a company sends", () => {
  test("someone new needs an invitation, unless everyone may come", () => {
    const { auth, as } = server;
    const id = northwind();
    expect(sent(id, "noor@northwind.example")).toMatchObject({ action: "reject", code: "not_invited" });
    invite(auth, as("ada"), "noor@northwind.example", null);
    expect(sent(id, "Noor@northwind.example")).toEqual({ action: "continue" });
    changeCompany(auth, as("ada"), id, { newcomers: { let: "everyone" } });
    expect(sent(id, "pia@northwind.example")).toEqual({ action: "continue" });
  });

  test("everyone new starts with the role chosen for them, and an invitation says more", () => {
    const { auth, as, signUp } = server;
    const id = northwind();
    const gift = { role: "viewer", project: DEFAULT_PROJECT, environments: null };
    changeCompany(auth, as("ada"), id, { newcomers: { let: "everyone", gift } });
    welcome(auth, signUp("pia"), { as: "vouched for", email: "pia@northwind.example", gift: welcomeGift(auth, id) });
    expect(can(as("pia").access, "telemetry:read", production)).toBe(true);
    expect(can(as("pia").access, "issues:write", production)).toBe(false);
    invite(auth, as("ada"), "noor@northwind.example", { role: "responder", on: { project: DEFAULT_PROJECT, environments: null } });
    welcome(auth, signUp("noor"), { as: "vouched for", email: "noor@northwind.example", gift: welcomeGift(auth, id) });
    expect(can(as("noor").access, "issues:write", production)).toBe(true);
    expect(() => changeCompany(auth, as("ada"), id, { newcomers: { let: "everyone", gift: { ...gift, role: "nobody-made-this" } } })).toThrow();
  });

  test("an e-mail outside its domains is not theirs to vouch for", () => {
    expect(sent(northwind(), "someone@contoso.example")).toMatchObject({ action: "reject", code: "other_domain" });
  });

  test("an account that exists is never taken because the e-mail is the same", () => {
    const { auth, as, idOf } = server;
    const id = northwind();
    expect(sent(id, "vera@northwind.example")).toMatchObject({ action: "reject", code: "has_account" });
    matchSelf(auth, as("vera"), id);
    expect(sent(id, "vera@northwind.example")).toEqual({ action: "link", userId: idOf("vera"), profile: "preserve" });
    // Once.
    expect(sent(id, "vera@northwind.example")).toMatchObject({ code: "has_account" });
    connect(id, idOf("vera"), "v-1");
    // Their e-mail at the company may change. Who they are does not.
    expect(sent(id, "vera.lind@northwind.example", "v-1")).toEqual({ action: "continue" });
  });

  test("an admin matches people who can do less than they can", () => {
    const { auth, as, idOf } = server;
    const id = northwind();
    setRole(auth, as("ada"), idOf("mina"), { role: "admin", on: { project: null, environments: null } });
    expect(() => matchPerson(auth, as("mina"), id, idOf("ada"), "ada@northwind.example")).toThrow("owner");
    expect(() => matchPerson(auth, as("ada"), id, idOf("vera"), "vera@contoso.example")).toThrow("northwind.example, not");
    matchPerson(auth, as("ada"), id, idOf("vera"), "v.lind@northwind.example");
    expect(sent(id, "v.lind@northwind.example")).toMatchObject({ action: "link", userId: idOf("vera") });
  });

  test("before it is open, only owners may try it", () => {
    const { auth, as, idOf } = server;
    const id = northwind({ open: false });
    invite(auth, as("ada"), "noor@northwind.example", null);
    expect(sent(id, "noor@northwind.example")).toMatchObject({ code: "not_open" });
    matchSelf(auth, as("vera"), id);
    expect(sent(id, "vera@northwind.example")).toMatchObject({ code: "not_open" });
    matchSelf(auth, as("ada"), id);
    expect(sent(id, "ada@northwind.example")).toMatchObject({ action: "link", userId: idOf("ada") });
  });
});

describe("only through the company", () => {
  const only = () => setPolicy(server.auth, server.as("ada"), { signIn: "company-only" });

  test("needs a company that works and an owner who can come back without it", () => {
    const { auth, idOf } = server;
    expect(only).toThrow("an owner has to sign in through the company");
    northwind();
    auth.query("UPDATE user SET twoFactorEnabled = 0").run();
    expect(only).toThrow("Keep a way back in");
    twoFactorOn(idOf("ada"));
    only();
    expect(policyOf(auth).signIn).toBe("company-only");
  });

  test("ends every other session, and lets an owner with two-factor back in", () => {
    const { auth, as, idOf } = server;
    const id = northwind();
    twoFactorOn(idOf("ada"));
    twoFactorOn(idOf("vera"));
    const [byCompany, byOwner] = [session(idOf("vera"), id), session(idOf("ada"), "password")];
    session(idOf("vera"), "password");
    session(idOf("omar"), "app");
    only();
    expect([idOf("vera"), idOf("omar"), idOf("ada")].map(sessionIds)).toEqual([[byCompany], [], [byOwner]]);
    expect(mayComeThrough(auth, idOf("vera"), "password")).toBe(false);
    expect(mayComeThrough(auth, idOf("vera"), "app")).toBe(false);
    expect(mayComeThrough(auth, idOf("vera"), id)).toBe(true);
    expect(mayComeThrough(auth, idOf("ada"), "password")).toBe(true);
    expect(() => openCompany(auth, as("ada"), id, false)).toThrow("Allow other ways to sign in first");
    expect(() => removeCompany(auth, as("ada"), id)).toThrow("Allow other ways to sign in first");
  });
});

describe("rules", () => {
  test("each one needs its own right, and stays within reason", () => {
    const { auth, as, idOf } = server;
    setRole(auth, as("ada"), idOf("mina"), { role: "admin", on: { project: null, environments: null } });
    expect(setPolicy(auth, as("mina"), { sessionDays: 7 }).after.sessionDays).toBe(7);
    expect(() => setPolicy(auth, as("mina"), { auditDays: 90 })).toThrow("Choose who the owners are");
    expect(() => setPolicy(auth, as("vera"), { sessionDays: 30 })).toThrow("Set up company sign-in");
    expect(() => setPolicy(auth, as("ada"), { sessionDays: 365 })).toThrow("between 1 and 90 days");
    expect(setPolicy(auth, as("mina"), { auditDays: policyOf(auth).auditDays, agentMaxDays: 30 }).after.agentMaxDays).toBe(30);
  });

  test("shorter sessions shorten the ones already open", () => {
    const { auth, as, idOf } = server;
    session(idOf("vera"), "password");
    setPolicy(auth, as("ada"), { sessionDays: 2 });
    const { expiresAt } = auth.query<{ expiresAt: string }, []>("SELECT expiresAt FROM session").get()!;
    expect(Date.parse(expiresAt) - Date.now()).toBeLessThanOrEqual(2 * 86_400_000);
  });

  test("two-factor is asked of those it concerns, after a delay that starts on their next visit", () => {
    const { auth, as, idOf } = server;
    auth.query("UPDATE user SET twoFactorEnabled = 0").run();
    const id = northwind();
    const by = (name: string, from = "password") => twoFactorBy(auth, { user: idOf(name), from, access: as(name).access }, 1_000);
    expect(by("vera")).toBeNull();
    const ada = { ...as("ada"), session: { id: "s", from: "password", at: Date.now() } };
    expect(() => setPolicy(auth, ada, { twoFactor: "admins" })).toThrow("Turn on two-factor for yourself first");
    twoFactorOn(idOf("ada"));
    setPolicy(auth, ada, { twoFactor: "admins", twoFactorGraceDays: 3 });
    expect([by("ada"), by("vera")]).toEqual([null, null]);
    setPolicy(auth, ada, { twoFactor: "everyone" });
    expect(by("vera")).toBe(1_000 + 3 * 86_400_000);
    expect(twoFactorBy(auth, { user: idOf("vera"), from: "password", access: as("vera").access }, 9_000)).toBe(1_000 + 3 * 86_400_000);
    // The code is asked after a password. Another way in has to ask for one itself.
    twoFactorOn(idOf("vera"));
    expect(by("vera")).toBeNull();
    expect(by("vera", id)).not.toBeNull();
    changeCompany(auth, as("ada"), id, { secondFactor: true });
    expect(by("vera", id)).toBeNull();
    // An agent waits like its person, unless the person has a company that asks for a second factor.
    expect([bestWayOf(auth, idOf("omar")), by("omar", bestWayOf(auth, idOf("omar")))]).toEqual(["password", expect.any(Number)]);
    connect(id, idOf("omar"), "o-1");
    expect([bestWayOf(auth, idOf("omar")), by("omar", bestWayOf(auth, idOf("omar")))]).toEqual([id, null]);
  });
});

describe("sessions", () => {
  test("someone sees theirs, and ends one or all the others", () => {
    const { auth, idOf } = server;
    const [here, phone, old] = [session(idOf("vera"), "password"), session(idOf("vera"), "app"), session(idOf("vera"), "password")];
    const others = session(idOf("omar"), "password");
    expect(sessionsOf(auth, idOf("vera"), here).filter(({ isThis }) => isThis).map(({ id }) => id)).toEqual([here]);
    expect(Object.keys(sessionsOf(auth, idOf("vera"), here)[0]!)).not.toContain("token");
    endSession(auth, idOf("vera"), phone);
    expect(() => endSession(auth, idOf("vera"), others)).toThrow("ended already");
    expect(sessionIds(idOf("vera"))).toEqual([here, old].sort());
    expect(endOtherSessions(auth, idOf("vera"), here)).toBe(1);
    expect(sessionIds(idOf("omar"))).toEqual([others]);
  });

  test("turning an account off ends them", () => {
    const { auth, as, idOf } = server;
    session(idOf("vera"), "password");
    setDisabled(auth, as("ada"), idOf("vera"), true);
    expect(sessionIds(idOf("vera"))).toEqual([]);
  });

  test("what opens a door for others needs a recent sign-in, except on one's own machine", () => {
    const at = (minutes: number) => () => justSignedIn({ session: { id: "s", from: "password", at: Date.now() - minutes * 60_000 } });
    expect(at(9)).not.toThrow();
    expect(at(11)).toThrow(SIGN_IN_AGAIN);
    expect(() => justSignedIn({})).not.toThrow();
  });
});
