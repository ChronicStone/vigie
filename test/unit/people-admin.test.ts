import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { can, holdsAcross } from "../../server/access/can.ts";
import { give, heldByPerson, heldOnProject, setRole, take } from "../../server/access/grants.ts";
import { addRole, changeRole, removeRole, roles } from "../../server/access/own-roles.ts";
import { type Permission } from "../../server/access/permissions.ts";
import { archiveProject, changeEnvironment, changeProject, changeRetention, createEnvironment, createProject, projectsFor, projectsToRun } from "../../server/access/projects.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { addTeam, joinTeam, leaveTeam, removeTeam, renameTeam, teams } from "../../server/access/teams.ts";
import { EVERYWHERE } from "../../server/access/types.ts";
import { upgradedServer } from "../support/v1-server.ts";

const shop = { project: DEFAULT_PROJECT, environments: null };
const production = { project: DEFAULT_PROJECT, environment: "PRD" };

let server: Awaited<ReturnType<typeof upgradedServer>>;
beforeEach(async () => {
  spyOn(console, "warn").mockImplementation(() => {});
  server = await upgradedServer();
  // Mina is an admin, Omar runs the shop, and Vera reads.
  setRole(server.auth, server.as("ada"), server.idOf("mina"), { role: "admin", on: EVERYWHERE });
  setRole(server.auth, server.as("ada"), server.idOf("omar"), { role: "maintainer", on: shop });
  setRole(server.auth, server.as("ada"), server.idOf("vera"), { role: "viewer", on: shop });
});
afterEach(() => server[Symbol.dispose]());

describe("teams", () => {
  test("give everyone in them the same access, until they leave", () => {
    const { auth, as, idOf } = server;
    const { id } = addTeam(auth, as("mina"), "Support");
    give(auth, as("mina"), { team: id }, { role: "responder", on: shop });
    joinTeam(auth, as("mina"), id, idOf("vera"));
    expect(can(as("vera").access, "issues:write", production)).toBe(true);
    expect(teams(auth)).toEqual([{ id, name: "Support", people: [{ id: idOf("vera"), name: expect.any(String), email: "vera@northwind.example" }] }]);
    expect(heldByPerson(auth, idOf("vera")).map(({ holder, role }) => [holder.type, role.id])).toEqual([["person", "viewer"], ["team", "responder"]]);
    leaveTeam(auth, as("mina"), id, idOf("vera"));
    expect(can(as("vera").access, "issues:write", production)).toBe(false);
    joinTeam(auth, as("mina"), id, idOf("vera"));
    removeTeam(auth, as("mina"), id);
    expect(can(as("vera").access, "issues:write", production)).toBe(false);
    expect(can(as("vera").access, "telemetry:read", production)).toBe(true);
  });

  test("nobody adds someone to a team that can do more than they can", () => {
    const { auth, as, idOf } = server;
    const { id } = addTeam(auth, as("ada"), "Everything");
    expect(() => give(auth, as("ada"), { team: id }, { role: "owner", on: EVERYWHERE })).toThrow("Only a person can be an owner");
    give(auth, as("ada"), { team: id }, { role: "maintainer", on: shop });
    addRole(auth, as("ada"), { level: "org", name: "Office", says: "", permissions: ["people:manage"] });
    const office = roles(auth).find(({ name }) => name === "Office")!.id;
    setRole(auth, as("ada"), idOf("vera"), { role: office, on: EVERYWHERE });
    expect(() => joinTeam(auth, as("vera"), id, idOf("vera"))).toThrow("because you do not have this right yourself");
    expect(() => joinTeam(auth, as("omar"), id, idOf("vera"))).toThrow("Invite and remove people");
    joinTeam(auth, as("mina"), id, idOf("vera"));
  });

  test("a name is one team's", () => {
    const { auth, as } = server;
    const { id } = addTeam(auth, as("ada"), "Support");
    expect(() => addTeam(auth, as("ada"), " support ")).toThrow("already");
    expect(() => addTeam(auth, as("ada"), " ")).toThrow("Give the team a name");
    expect(renameTeam(auth, as("ada"), id, "support").after.name).toBe("support");
  });
});

describe("roles made here", () => {
  const role = (permissions: Permission[], level: "org" | "project" = "project", name = "Night shift") => ({ level, name, says: "Watches at night", permissions });

  test("work like the others, and follow their changes at once", () => {
    const { auth, as, idOf } = server;
    const { id } = addRole(auth, as("mina"), role(["telemetry:read", "alerts:write"]));
    setRole(auth, as("mina"), idOf("vera"), { role: id, on: shop });
    expect([can(as("vera").access, "alerts:write", production), can(as("vera").access, "issues:write", production)]).toEqual([true, false]);
    changeRole(auth, as("mina"), id, role(["telemetry:read", "issues:write"]));
    expect([can(as("vera").access, "alerts:write", production), can(as("vera").access, "issues:write", production)]).toEqual([false, true]);
    expect(() => removeRole(auth, as("mina"), id)).toThrow("Someone still has this role");
    setRole(auth, as("mina"), idOf("vera"), null);
    removeRole(auth, as("mina"), id);
    expect(roles(auth).some((each) => each.id === id)).toBe(false);
  });

  test("hold only what makes sense, and what their maker has", () => {
    const { auth, as } = server;
    const add = (...given: Parameters<typeof role>) => () => addRole(auth, as("mina"), role(...given));
    expect(add([])).toThrow("at least one right");
    expect(add(["people:manage"])).toThrow("about the whole server");
    expect(add(["sql:run"])).toThrow('needs "See who people are');
    expect(add(["telemetry:send"])).toThrow("cannot be in a role made here");
    expect(add(["owners:manage"], "org")).toThrow("cannot be in a role made here");
    expect(add(["telemetry:read"], "project", "viewer")).toThrow("already");
    expect(() => addRole(auth, as("omar"), role(["telemetry:read"]))).toThrow("Create and change roles");
  });

  test("those that come with Vigie and those from V1 stay as they are", () => {
    const { auth, as } = server;
    for (const id of ["viewer", "owner"]) expect(() => changeRole(auth, as("ada"), id, role(["telemetry:read"]))).toThrow("comes with Vigie");
    expect(roles(auth).filter(({ canChange }) => canChange)).toEqual([]);
  });
});

describe("access to one project", () => {
  test("whoever runs it sees who can open it, and gives or takes only there", () => {
    const { auth, as, idOf } = server;
    const list = () => heldOnProject(auth, DEFAULT_PROJECT).map(({ holder, role, project }) => [holder.type, role.id, project?.id ?? null]);
    expect(list()).toContainEqual(["person", "owner", null]);
    expect(list()).toContainEqual(["person", "viewer", DEFAULT_PROJECT]);
    const id = give(auth, as("omar"), { user: idOf("vera") }, { role: "responder", on: { ...shop, environments: new Set(["STG"]) }, expires: Date.now() + 1000 });
    expect(heldByPerson(auth, idOf("vera")).at(-1)).toMatchObject({ id, environments: ["STG"], by: "omar", expires: expect.any(Number) });
    expect(take(auth, as("omar"), id)).toMatchObject({ id, role: { id: "responder" } });
    const theirs = heldByPerson(auth, idOf("mina"))[0]!.id;
    expect(() => take(auth, as("omar"), theirs)).toThrow("You cannot take this access away");
    expect(() => give(auth, as("ada"), { user: idOf("vera") }, { role: "viewer", on: shop, expires: 1 })).toThrow("ended already");
    expect(() => give(auth, as("ada"), { user: idOf("vera") }, { role: "viewer", on: { project: "nowhere", environments: null } })).toThrow("This project does not exist");
  });
});

describe("projects", () => {
  test("a new one has the usual environments, a name for its telemetry, and nobody but admins in it", () => {
    const { auth, as } = server;
    const made = createProject(auth, as("mina"), { name: "Depot", slug: "depot" });
    expect(made).toMatchObject({ slug: "depot", dataKey: "depot", archived: false, canArchive: true });
    expect(made.environments.map(({ key }) => key)).toEqual(["PRD", "STG"]);
    expect(projectsFor(auth, as("omar").access).map(({ id }) => id)).toEqual([DEFAULT_PROJECT]);
    expect(projectsToRun(auth, as("omar").access).map(({ id }) => id)).toEqual([DEFAULT_PROJECT]);
    expect(projectsFor(auth, as("mina").access).map(({ id }) => id)).toEqual([DEFAULT_PROJECT, made.id]);
    expect(holdsAcross(as("omar").access, "project:manage", { project: made.id, environments: null })).toBe(false);
    expect(() => changeProject(auth, as("omar"), made.id, { name: "Mine" })).toThrow("does not exist");
    expect(() => createProject(auth, as("omar"), { name: "Mine", slug: "mine" })).toThrow("Create and archive projects");
  });

  test("a short name belongs to one project, archived ones included", () => {
    const { auth, as } = server;
    const { id } = createProject(auth, as("ada"), { name: "Depot", slug: "depot" });
    archiveProject(auth, as("ada"), id, true);
    expect(() => createProject(auth, as("ada"), { name: "Depot", slug: "depot" })).toThrow("taken");
    expect(() => createProject(auth, as("ada"), { name: "Depot", slug: "The Depot" })).toThrow("small letters");
    expect(projectsFor(auth, as("ada").access).map((project) => project.id)).toEqual([DEFAULT_PROJECT]);
    expect(projectsToRun(auth, as("ada").access).map(({ archived }) => archived)).toEqual([false, true]);
    archiveProject(auth, as("ada"), id, false);
    expect(projectsFor(auth, as("ada").access)).toHaveLength(2);
    expect(() => archiveProject(auth, as("ada"), DEFAULT_PROJECT, true)).toThrow("The first project stays");
  });

  test("two environments never have one name on screen", () => {
    const { auth, as } = server;
    const made = createEnvironment(auth, as("ada"), DEFAULT_PROJECT, { key: "demo", label: "Showroom", protected: false }).environments.length;
    expect(() => createEnvironment(auth, as("ada"), DEFAULT_PROJECT, { key: "demo-2", label: "showroom", protected: false })).toThrow("already calls demo Showroom");
    expect(() => changeEnvironment(auth, as("ada"), DEFAULT_PROJECT, "STG", { label: "SHOWROOM" })).toThrow("already calls demo Showroom");
    expect(changeEnvironment(auth, as("ada"), DEFAULT_PROJECT, "demo", { label: "showroom" }).after.label).toBe("showroom");
    expect(createEnvironment(auth, as("ada"), DEFAULT_PROJECT, { key: "demo-3", label: "", protected: false }).environments).toHaveLength(made + 1);
  });

  test("whoever runs it changes its name, agents and environments", () => {
    const { auth, as } = server;
    expect(changeProject(auth, as("omar"), DEFAULT_PROJECT, { name: "Shop", agents: "off" }).after).toMatchObject({ name: "Shop", agents: "off" });
    const { environments } = createEnvironment(auth, as("omar"), DEFAULT_PROJECT, { key: "demo", label: "", protected: false });
    expect(environments.at(-1)).toEqual({ key: "demo", label: "demo", protected: false, seenOnly: false });
    expect(() => createEnvironment(auth, as("omar"), DEFAULT_PROJECT, { key: "demo", label: "Demo", protected: false })).toThrow("already");
    expect(() => createEnvironment(auth, as("omar"), DEFAULT_PROJECT, { key: "a b", label: "", protected: false })).toThrow("as the application sends it");
    expect(changeEnvironment(auth, as("omar"), DEFAULT_PROJECT, "demo", { label: "Demo", protected: true }).after).toMatchObject({ label: "Demo", protected: true });
    expect(() => changeEnvironment(auth, as("vera"), DEFAULT_PROJECT, "demo", { protected: false })).toThrow("You may not do this");
  });
});

describe("how long a project keeps its data", () => {
  test("is for whoever runs it, kind by kind", () => {
    const { auth, as } = server;
    expect(changeRetention(auth, as("omar"), DEFAULT_PROJECT, { logs: 14 }).after).toEqual({ traces: 30, metrics: 30, logs: 14, summaries: 400 });
    expect(() => changeRetention(auth, as("vera"), DEFAULT_PROJECT, { logs: 1 })).toThrow();
    const { id } = createProject(auth, as("mina"), { name: "Warehouse", slug: "warehouse" });
    expect(() => changeRetention(auth, as("omar"), id, { logs: 1 })).toThrow();
  });
  test("is whole days, one at least", () => {
    const { auth, as } = server;
    for (const logs of [0, -1, 1.5, 4000, Number.NaN]) expect(() => changeRetention(auth, as("omar"), DEFAULT_PROJECT, { logs })).toThrow("1 to 3650 days");
    expect(changeRetention(auth, as("omar"), DEFAULT_PROJECT, {}).after.logs).toBe(90);
  });
});
