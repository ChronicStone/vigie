import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { accessOfAgent, agentsOf, type Choice, connect, disconnect, offerTo } from "../../server/access/agents.ts";
import { can, localAccess } from "../../server/access/can.ts";
import { addEnvironments } from "../../server/access/projects.ts";
import { accessOfPerson, addGrant } from "../../server/access/store.ts";
import { type Doer } from "../../server/access/types.ts";
import { COMMAND_LINE } from "../../server/auth/command-line-name.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { addProject, startAccounts } from "../support/new-server.ts";

/** Ada works on the shop everywhere, and on the depot's test environment only. */
const SHOP = "default";
const WAREHOUSE = "depot";
const person = (id: string): Doer => ({ name: id, access: accessOfPerson(authDb, id) });
const addPerson = (id: string) => {
  authDb.query("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)").run(id, id, `${id}@northwind.example`);
  authDb.query("INSERT INTO member (user_id) VALUES (?)").run(id);
};
beforeAll(async () => {
  await startAccounts();
  addProject(WAREHOUSE);
  addEnvironments(authDb, WAREHOUSE, ["PRD", "STG"]);
  addPerson("ada");
  addPerson("bo");
});
// Every unit test shares one database.
afterAll(() => authDb.query("DELETE FROM project WHERE id = ?").run(WAREHOUSE));
const setPolicy = (agents: string) => authDb.query("UPDATE org SET policy = json_set(policy, '$.agents', ?)").run(agents);
beforeEach(() => {
  authDb.exec("DELETE FROM agent_grant; DELETE FROM access_grant; UPDATE project SET agents = 'write'; UPDATE member SET disabled_at = NULL");
  setPolicy("write");
  addGrant(authDb, { to: { user: "ada" }, role: "responder", on: { project: SHOP, environments: null }, source: "manual" });
  addGrant(authDb, { to: { user: "ada" }, role: "responder", on: { project: WAREHOUSE, environments: new Set(["STG"]) }, source: "manual" });
});
afterEach(() => setPolicy("write"));

const assistant = { id: "https://assistant.example/client.json", name: "Assistant", host: "assistant.example" };
const reads: Choice = { projects: [SHOP], environments: null, rights: ["telemetry:read"], days: 30 };
const connected = (choice: Partial<Choice> = {}) => connect(authDb, person("ada"), assistant, { ...reads, ...choice });
const now = (id: string, client = assistant.id) => accessOfAgent(authDb, id, client);
const at = (project: string, environment: string) => ({ project, environment });

describe("an agent", () => {
  test("does what was agreed, where it was agreed", () => {
    const agent = now(connected({ rights: ["telemetry:read", "issues:write"], environments: ["STG"] }))!;
    expect(agent.name).toBe("Assistant");
    expect(agent.access.principal).toEqual({ type: "agent", userId: "ada", grantId: expect.any(String), clientId: assistant.id });
    expect(can(agent.access, "issues:write", at(SHOP, "STG"))).toBe(true);
    expect(can(agent.access, "issues:write", at(SHOP, "PRD"))).toBe(false);
    expect(can(agent.access, "alerts:write", at(SHOP, "STG"))).toBe(false);
    expect(can(agent.access, "telemetry:read", at(WAREHOUSE, "STG"))).toBe(false);
  });

  test("never does what its person may not, even when every environment was chosen", () => {
    const { access } = now(connected({ projects: [SHOP, WAREHOUSE] }))!;
    expect(can(access, "telemetry:read", at(WAREHOUSE, "STG"))).toBe(true);
    expect(can(access, "telemetry:read", at(WAREHOUSE, "PRD"))).toBe(false);
  });

  test("stops as soon as its person loses the right, is turned off, or agents are", () => {
    const id = connected({ rights: ["telemetry:read", "issues:write"] });
    const may = (right: "telemetry:read" | "issues:write") => can(now(id)!.access, right, at(SHOP, "PRD"));
    expect([may("telemetry:read"), may("issues:write")]).toEqual([true, true]);
    setPolicy("read");
    expect([may("telemetry:read"), may("issues:write")]).toEqual([true, false]);
    setPolicy("write");
    authDb.exec("UPDATE project SET agents = 'off' WHERE id = 'default'");
    expect(may("telemetry:read")).toBe(false);
    authDb.exec("UPDATE project SET agents = 'write'; UPDATE member SET disabled_at = 1 WHERE user_id = 'ada'");
    expect(may("telemetry:read")).toBe(false);
    authDb.exec("UPDATE member SET disabled_at = NULL; DELETE FROM access_grant");
    expect(may("telemetry:read")).toBe(false);
  });

  test("is not another program's, and ends on its day", () => {
    const id = connected({ days: 7 });
    expect(now(id, "https://other.example/client.json")).toBeNull();
    expect(accessOfAgent(authDb, id, assistant.id, Date.now() + 8 * 86_400_000)).toBeNull();
  });
});

describe("connecting one", () => {
  test("offers only what this person has and agents may have", () => {
    const offered = () => Object.fromEntries(offerTo(authDb, person("ada").access, assistant.id).projects.map(({ id, environments, rights }) => [id, { environments: environments.map(({ key }) => key), rights }]));
    expect(offered().depot).toMatchObject({ environments: ["STG"] });
    expect(offered().default!.rights).toContain("issues:write");
    expect(offered().default!.rights).not.toContain("tasks:act");
    authDb.exec("UPDATE project SET agents = 'read' WHERE id = 'default'; UPDATE project SET agents = 'off' WHERE id = 'depot'");
    expect(Object.keys(offered())).toEqual([SHOP]);
    expect(offered().default!.rights.filter((right) => right.endsWith(":write"))).toEqual([]);
    expect(offerTo(authDb, person("bo").access, assistant.id).projects).toEqual([]);
  });

  test("the command line is its person's own, whatever agents may do", () => {
    addGrant(authDb, { to: { user: "ada" }, role: "maintainer", on: { project: SHOP, environments: null }, source: "manual" });
    setPolicy("off");
    const offer = offerTo(authDb, person("ada").access, COMMAND_LINE);
    const rights = offer.projects.find(({ id }) => id === SHOP)!.rights;
    expect(rights).toEqual(expect.arrayContaining(["project:manage", "alerts:write"]));
    expect(rights).not.toContain("keys:manage");
    // What Ada may only do in the shop stays in the shop.
    expect(offer.projects.find(({ id }) => id === WAREHOUSE)!.rights).not.toContain("project:manage");
    const id = connect(authDb, person("ada"), { id: COMMAND_LINE, name: "Vigie command line", host: null }, { ...reads, rights: ["telemetry:read", "project:manage"] });
    expect(can(now(id, COMMAND_LINE)!.access, "project:manage", { project: SHOP })).toBe(true);
    authDb.exec("DELETE FROM access_grant WHERE role_id = 'maintainer'");
    expect(can(now(id, COMMAND_LINE)!.access, "project:manage", { project: SHOP })).toBe(false);
  });

  test("refuses what was not on offer", () => {
    expect(() => connected({ projects: [] })).toThrow("Choose projects");
    expect(() => connected({ projects: [SHOP, "elsewhere"] })).toThrow("Choose projects");
    expect(() => connected({ projects: [WAREHOUSE], environments: ["PRD"] })).toThrow("environments of these projects");
    expect(() => connected({ environments: [] })).toThrow("Choose an environment");
    expect(() => connected({ rights: ["issues:write"] })).toThrow("at least the right to read");
    expect(() => connected({ rights: ["telemetry:read", "tasks:act"] })).toThrow("cannot give this right");
    expect(() => connected({ rights: ["telemetry:read", "keys:manage"] })).toThrow("cannot give this right");
    expect(() => connected({ rights: ["telemetry:read", "sql:run"] })).toThrow("cannot give this right");
    expect(() => connected({ days: 91 })).toThrow("90 days at most");
    expect(() => connect(authDb, { name: "You", access: localAccess() }, assistant, reads)).toThrow("signed in");
  });
});

test("people see and disconnect their own agents, and an owner everyone's", () => {
  const id = connected();
  const owner: Doer = { name: "Olu", access: localAccess() };
  expect(agentsOf(authDb, person("ada"))).toMatchObject([{ id, client: { host: "assistant.example" }, person: { name: "ada" }, projects: [SHOP], rights: ["telemetry:read"] }]);
  expect(agentsOf(authDb, person("bo"))).toEqual([]);
  expect(() => disconnect(authDb, person("bo"), id)).toThrow("not connected");
  expect(agentsOf(authDb, owner)).toHaveLength(1);
  disconnect(authDb, owner, id);
  expect(now(id)).toBeNull();
  expect(agentsOf(authDb, person("ada"))).toEqual([]);
});
