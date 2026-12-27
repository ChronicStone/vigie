import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { admit } from "../../server/api/place.ts";
import { asCaller } from "../../server/api/caller.ts";
import { type Actor } from "../../server/api/http.ts";
import { placePerson, projectPeople } from "../../server/api/project-people.ts";
import { addRole } from "../../server/access/own-roles.ts";
import { accessOfPerson, addGrant, DEFAULT_PROJECT } from "../../server/access/store.ts";
import { addTeam, joinTeam } from "../../server/access/teams.ts";
import { authDb } from "../../server/state/auth-db.ts";
import { db } from "../../server/state/db.ts";
import { addProject, owner, startAccounts } from "../support/new-server.ts";

/** Omar runs the shop, Sana runs only its test environment, and the depot is a project neither has. */
const NAMES = ["ada", "omar", "sana", "vera", "noor", "gone"];
const idOf = (name: string) => `pp-${name}`;
const actor = (name: string): Actor => ({ id: idOf(name), name, through: "app", access: accessOfPerson(authDb, idOf(name)) });
const page = (name: string, project = DEFAULT_PROJECT) => asCaller(actor(name), project, () => projectPeople(actor(name)));
const place = (name: string, person: string, role: string | null, environments: string[] | null = null, project = DEFAULT_PROJECT) => () => asCaller(actor(name), project, () => placePerson({ person: idOf(person), role, environments }, actor(name)));
const heldBy = (person: string) => authDb.query<{ role: string; project: string | null; environments: string | null }, [string]>("SELECT role_id AS role, project_id AS project, environments FROM access_grant WHERE user_id = ? ORDER BY created_at, role_id").all(idOf(person)).map(({ role, project, environments }) => [role, project, environments].join(" ")).toSorted();

const clear = () => authDb.exec("DELETE FROM user WHERE id LIKE 'pp-%'; DELETE FROM team WHERE name = 'Night'; DELETE FROM access_grant WHERE user_id LIKE 'pp-%'");
beforeAll(async () => {
  await startAccounts();
  addProject("depot");
});
beforeEach(() => {
  clear();
  for (const name of NAMES) {
    authDb.query("INSERT INTO user (id, name, email, emailVerified, createdAt, updatedAt) VALUES (?, ?, ?, 1, 0, 0)").run(idOf(name), name, `${name}@comptoir-lune.example`);
    authDb.query("INSERT INTO member (user_id, disabled_at) VALUES (?, ?)").run(idOf(name), name === "gone" ? 1 : null);
  }
  const give = (name: string, role: string, project: string | null, environments?: string[]) => addGrant(authDb, { to: { user: idOf(name) }, role, on: { project, environments: environments ? new Set(environments) : null }, source: "manual" });
  give("ada", "owner", null);
  give("omar", "maintainer", DEFAULT_PROJECT);
  give("sana", "maintainer", DEFAULT_PROJECT, ["STG"]);
  give("vera", "viewer", DEFAULT_PROJECT);
  give("vera", "responder", "depot");
});
afterAll(clear);

describe("whoever runs a project", () => {
  test("sees who can open it, and nothing of what they have elsewhere", () => {
    const { people, others } = page("omar");
    expect(people.filter(({ id }) => id.startsWith("pp-")).map(({ name, held }) => [name, ...held.map(({ role, mine }) => `${role.id} ${mine}`)])).toEqual([["ada", "owner false"], ["omar", "maintainer true"], ["sana", "maintainer true"], ["vera", "viewer true"]]);
    // Someone turned off is not offered.
    expect(others.filter(({ id }) => id.startsWith("pp-"))).toEqual([{ id: idOf("noor"), name: "noor", email: "noor@comptoir-lune.example" }]);
    expect(JSON.stringify(people)).not.toContain("depot");
  });

  test("sees those a team lets in, whose access is changed in the team", () => {
    const by = { name: "ada", access: owner.access };
    const { id } = addTeam(authDb, by, "Night");
    addGrant(authDb, { to: { team: id }, role: "responder", on: { project: DEFAULT_PROJECT, environments: null }, source: "manual" });
    joinTeam(authDb, by, id, idOf("noor"));
    expect(page("omar").people.find(({ name }) => name === "noor")?.held).toMatchObject([{ holder: { type: "team", name: "Night" }, mine: false }]);
  });

  test("gives one role a place: another one takes its stead, and none takes it away", () => {
    place("omar", "noor", "viewer")();
    expect(heldBy("noor")).toEqual(["viewer default "]);
    place("omar", "noor", "responder")();
    expect(heldBy("noor")).toEqual(["responder default "]);
    place("omar", "noor", "maintainer", ["STG"])();
    expect(heldBy("noor")).toEqual(['maintainer default ["STG"]', "responder default "]);
    place("omar", "noor", null)();
    expect(heldBy("noor")).toEqual(['maintainer default ["STG"]']);
    place("omar", "vera", null)();
    expect(heldBy("vera")).toEqual(["responder depot "]);
    const said = db.query<{ action: string }, [string]>("SELECT action FROM audit_event WHERE target_id = ? ORDER BY id").all(idOf("noor"));
    expect(said.map(({ action }) => action)).toEqual(["Gave access", "Changed a person's access", "Gave access", "Took access away"]);
  });

  test("is offered only what they may give", () => {
    expect(page("omar").places.map(({ environment }) => environment)).toEqual([null, "PRD", "STG"]);
    for (const { roles } of page("omar").places) expect(roles).toEqual(["maintainer", "responder", "support", "viewer"]);
    expect(page("sana").places.map(({ environment }) => environment)).toEqual(["STG"]);
  });
});

describe("what they cannot do", () => {
  test("give a role of the company, or one that can do more than they can", () => {
    for (const role of ["owner", "admin", "auditor"]) expect(place("omar", "noor", role)).toThrow("You cannot give access here");
    const { id } = addRole(authDb, { name: "ada", access: owner.access }, { level: "project", name: "Reads rows", says: "", permissions: ["telemetry:read", "personal-data:read", "app-data:read", "app-data:sql"] });
    expect(place("omar", "noor", id)).toThrow("you do not have this right yourself");
    expect(page("omar").places[0]!.roles).not.toContain(id);
    expect(heldBy("noor")).toEqual([]);
    authDb.query("DELETE FROM role WHERE id = ?").run(id);
  });

  test("touch another project, or know of it", () => {
    expect(() => page("omar", "depot")).toThrow("This project does not exist");
    expect(place("omar", "vera", null, null, "depot")).toThrow("This project does not exist");
    expect(heldBy("vera")).toEqual(["responder depot ", "viewer default "]);
  });

  test("give or take outside the environment they run", () => {
    expect(place("sana", "noor", "viewer")).toThrow("You cannot give access here");
    expect(place("sana", "noor", "viewer", ["PRD"])).toThrow("You cannot give access here");
    expect(place("sana", "noor", "viewer", ["STG", "PRD"])).toThrow("You cannot give access here");
    expect(place("sana", "vera", null)).toThrow("You cannot take this access away");
    expect(place("sana", "vera", "support")).toThrow("You cannot give access here");
    expect(heldBy("vera")).toEqual(["responder depot ", "viewer default "]);
    place("sana", "noor", "viewer", ["STG"])();
    expect(heldBy("noor")).toEqual(['viewer default ["STG"]']);
  });

  test("take what someone has everywhere", () => {
    expect(place("omar", "ada", null)).toThrow("already taken away");
    expect(heldBy("ada")).toEqual(["owner  "]);
  });

  test("open the page at all without the right to give", () => {
    for (const name of ["vera", "noor"]) expect(() => asCaller(actor(name), undefined, () => admit(actor(name), "project-access:manage", undefined))).toThrow();
  });
});
