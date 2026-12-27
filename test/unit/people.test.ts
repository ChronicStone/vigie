import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { can, reach } from "../../server/access/can.ts";
import { give, setRole, take } from "../../server/access/grants.ts";
import { endOneSession, endSessions, invitationFor, invitations, invite, isDisabled, members, mustOutrank, removePerson, setDisabled, welcome, whoToAsk } from "../../server/access/people.ts";
import { DEFAULT_PROJECT, owners, rolesForPeople } from "../../server/access/store.ts";
import { upgradedServer } from "../support/v1-server.ts";

const shop = { project: DEFAULT_PROJECT, environments: null };
const production = { project: DEFAULT_PROJECT, environment: "PRD" };
const responder = { role: "responder", on: shop };

let server: Awaited<ReturnType<typeof upgradedServer>>;
beforeEach(async () => {
  spyOn(console, "warn").mockImplementation(() => {});
  server = await upgradedServer();
});
afterEach(() => server[Symbol.dispose]());

describe("someone new", () => {
  test("sees nothing until someone gives them access, and knows who to ask", () => {
    const { auth, as, signUp } = server;
    welcome(auth, signUp("noor"), { as: "stranger", link: "" });
    expect(as("noor").access.allowances).toEqual([]);
    expect(whoToAsk(auth)).toEqual([{ name: expect.any(String), email: "ada@northwind.example" }]);

    setRole(auth, as("ada"), "noor", responder);
    expect(can(as("noor").access, "issues:write", production)).toBe(true);
    expect(can(as("noor").access, "tasks:act", production)).toBe(false);
  });

  test("gets what the invitation promised, once", () => {
    const { auth, as, signUp } = server;
    const link = invite(auth, as("ada"), " Noor@northwind.example ", { role: "viewer", on: { project: DEFAULT_PROJECT, environments: new Set(["STG"]) } });
    expect(invitationFor(auth, link)).toEqual({ email: "noor@northwind.example", by: "ada", to: "Default" });
    welcome(auth, signUp("noor"), { as: "stranger", link });
    expect(reach(as("noor").access, "telemetry:read")).toEqual([{ project: DEFAULT_PROJECT, environments: new Set(["STG"]) }]);

    expect(invitationFor(auth, link)).toBeNull();
    welcome(auth, signUp("pia"), { as: "stranger", link });
    expect(as("pia").access.allowances).toEqual([]);
  });

  test("an invited address counts only when the link or the company's sign-in proves it", () => {
    const { auth, as, signUp } = server;
    invite(auth, as("ada"), "noor@northwind.example", responder);
    welcome(auth, signUp("noor"), { as: "stranger", link: "" });
    expect(as("noor").access.allowances).toEqual([]);

    invite(auth, as("ada"), "pia@northwind.example", responder);
    welcome(auth, signUp("pia"), { as: "vouched for", email: "Pia@northwind.example" });
    expect(can(as("pia").access, "issues:write", production)).toBe(true);
  });

  test("an invitation may give nothing yet, and a new one replaces the last", () => {
    const { auth, as } = server;
    const first = invite(auth, as("ada"), "noor@northwind.example", responder);
    const second = invite(auth, as("ada"), "noor@northwind.example", null);
    expect(invitationFor(auth, first)).toBeNull();
    expect(invitationFor(auth, second)).not.toBeNull();
    expect(invitations(auth).filter(({ email }) => email === "noor@northwind.example").map(({ role }) => role)).toEqual([null]);
  });
});

describe("giving access", () => {
  test("nobody gives more than they have", () => {
    const { auth, as, idOf } = server;
    expect(() => setRole(auth, as("mina"), idOf("vera"), responder)).toThrow("You cannot");
    setRole(auth, as("ada"), idOf("mina"), { role: "admin", on: shop });
    setRole(auth, as("mina"), idOf("vera"), responder);
    expect(can(as("vera").access, "issues:write", production)).toBe(true);
    expect(() => setRole(auth, as("mina"), idOf("vera"), { role: "owner", on: shop })).toThrow("Choose who the owners are");
    expect(() => setRole(auth, as("mina"), idOf("ada"), null)).toThrow("You cannot take this access away.");
  });

  test("a maintainer gives access to their project only", () => {
    const { auth, as, idOf } = server;
    setRole(auth, as("ada"), idOf("omar"), { role: "maintainer", on: shop });
    const grant = give(auth, as("omar"), { user: idOf("vera") }, responder);
    expect(() => give(auth, as("omar"), { user: idOf("vera") }, { role: "responder", on: { project: null, environments: null } })).toThrow("You cannot give access here.");
    take(auth, as("omar"), grant);
    expect(can(as("vera").access, "issues:write", production)).toBe(false);
  });

  test("changing a role leaves what a team gives", () => {
    const { auth, as, idOf } = server;
    auth.exec("INSERT INTO team (id, org_id, name) VALUES ('on-call', 'default', 'On-call')");
    auth.query("INSERT INTO team_member VALUES ('on-call', ?)").run(idOf("vera"));
    give(auth, as("ada"), { team: "on-call" }, { role: "maintainer", on: shop });
    setRole(auth, as("ada"), idOf("vera"), null);
    expect(can(as("vera").access, "tasks:act", production)).toBe(true);
  });

  test("the roles on offer: ours, and V1's while someone has one", () => {
    const { auth, as, idOf } = server;
    const names = () => rolesForPeople(auth).map(({ id }) => id);
    expect(names()).toEqual(expect.arrayContaining(["owner", "admin", "maintainer", "responder", "viewer", "v1-viewer"]));
    expect(names()).not.toContain("sender");
    expect(names()).not.toContain("v1-token");
    setRole(auth, as("ada"), idOf("mina"), responder);
    expect(names()).not.toContain("v1-admin");
  });
});

describe("leaving", () => {
  test("the last owner can neither leave, be turned off, nor step down", () => {
    const { auth, as, idOf } = server;
    const ada = idOf("ada");
    for (const change of [() => setRole(auth, as("ada"), ada, responder), () => setDisabled(auth, as("ada"), ada, true), () => removePerson(auth, as("ada"), ada)]) expect(change).toThrow("Vigie needs at least one owner.");
    expect(owners(auth)).toEqual([ada]);

    setRole(auth, as("ada"), idOf("mina"), { role: "owner", on: shop });
    setRole(auth, as("mina"), ada, responder);
    expect(owners(auth)).toEqual([idOf("mina")]);
  });

  test("someone turned off is signed out, and comes back as they were", () => {
    const { auth, as, idOf } = server;
    const omar = idOf("omar");
    const session = auth.query("INSERT INTO session (id, token, userId, expiresAt, createdAt, updatedAt) VALUES (?, ?, ?, 9999999999999, 0, 0)");
    const open = () => auth.query("SELECT count(*) AS n FROM session WHERE userId = ?").get(omar);
    session.run("s1", "t1", omar);
    setDisabled(auth, as("ada"), omar, true);
    expect(open()).toEqual({ n: 0 });
    expect(isDisabled(auth, omar)).toBe(true);
    expect(as("omar").access.allowances).toEqual([]);
    expect(members(auth).find(({ id }) => id === omar)).toMatchObject({ disabled: true, role: "v1-operator" });

    setDisabled(auth, as("ada"), omar, false);
    expect(can(as("omar").access, "issues:write", production)).toBe(true);
    session.run("s2", "t2", omar);
    endSessions(auth, as("ada"), omar);
    expect(open()).toEqual({ n: 0 });
  });

  test("removing someone leaves nothing of theirs", () => {
    const { auth, as, idOf } = server;
    const omar = idOf("omar");
    removePerson(auth, as("ada"), omar);
    for (const [table, column] of [["account", "userId"], ["session", "userId"], ["twoFactor", "userId"], ["member", "user_id"], ["access_grant", "user_id"]]) expect(auth.query(`SELECT count(*) AS n FROM ${table} WHERE ${column} = ?`).get(omar), table).toEqual({ n: 0 });
  });

  test("only who can do as much as someone may choose their password", () => {
    const { auth, as, idOf } = server;
    setRole(auth, as("ada"), idOf("mina"), { role: "admin", on: shop });
    expect(() => mustOutrank(auth, as("mina"), idOf("omar"))).not.toThrow();
    expect(() => mustOutrank(auth, as("mina"), idOf("ada"))).toThrow();
    expect(() => mustOutrank(auth, as("omar"), idOf("vera"))).toThrow();
  });
});

test("an invitation sent by V1 still gives the role it promised", async () => {
  const hash = (secret: string) => new Bun.CryptoHasher("sha256").update(secret).digest("hex");
  using upgraded = await upgradedServer((auth) => {
    const waiting = auth.query("INSERT INTO invite (id, token_hash, email, role, invited_by, at, expires) VALUES (?, ?, ?, ?, 'Ada', 0, 9999999999999)");
    waiting.run("i1", hash("one"), "noor@northwind.example", "operator");
    waiting.run("i2", hash("two"), "pia@northwind.example", "owner");
  });
  const { auth, as, signUp } = upgraded;
  welcome(auth, signUp("noor"), { as: "stranger", link: "one" });
  expect(can(as("noor").access, "issues:write", production)).toBe(true);
  expect(can(as("noor").access, "tasks:act", production)).toBe(false);
  welcome(auth, signUp("pia"), { as: "stranger", link: "two" });
  expect(owners(auth)).toContain("pia");
});

test("one session of someone ends, by who may manage them, and the others go on", () => {
  const { auth, as, signUp } = server;
  signUp("noor");
  signUp("pia");
  setRole(auth, as("ada"), "noor", responder);
  const start = auth.query("INSERT INTO session (id, token, userId, createdAt, updatedAt, expiresAt) VALUES (?1, ?1, ?2, '2026-12-25', '2026-12-25', '2099-01-01')");
  for (const [id, who] of [["n1", "noor"], ["n2", "noor"], ["p1", "pia"]]) start.run(id!, who!);
  endOneSession(auth, as("ada"), "noor", "n1");
  expect(auth.query("SELECT id FROM session WHERE id IN ('n1', 'n2', 'p1') ORDER BY id").all()).toEqual([{ id: "n2" }, { id: "p1" }]);
  expect(() => endOneSession(auth, as("ada"), "noor", "p1")).toThrow("ended already");
  expect(() => endOneSession(auth, as("noor"), "pia", "p1")).toThrow();
});
