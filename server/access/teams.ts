import { type Database } from "bun:sqlite";
import { HttpError } from "../lib/http-error.ts";
import { administer } from "./door.ts";
import { checkGift, giftsOf } from "./grants.ts";
import { ORG } from "./store.ts";
import { type Doer } from "./types.ts";

/** People who get the same access. Being in a team adds to what someone was given themselves. */
export type Team = { id: string; name: string; people: { id: string; name: string; email: string }[] };

export function teams(db: Database): Team[] {
  const people = db.query<Team["people"][number], [string]>("SELECT u.id, u.name, u.email FROM team_member m JOIN user u ON u.id = m.user_id WHERE m.team_id = ? ORDER BY u.name");
  return db.query<{ id: string; name: string }, []>("SELECT id, name FROM team ORDER BY name").all().map((team) => ({ ...team, people: people.all(team.id) }));
}

export function teamNamed(db: Database, id: string) {
  const team = db.query<{ id: string; name: string }, [string]>("SELECT id, name FROM team WHERE id = ?").get(id);
  if (!team) throw new HttpError(404, "This team does not exist.");
  return team;
}

function freeName(db: Database, name: string, own = "") {
  const clean = name.trim();
  if (!clean) throw new HttpError(400, "Give the team a name.");
  if (db.query("SELECT 1 FROM team WHERE lower(name) = lower(?) AND id != ?").get(clean, own)) throw new HttpError(409, `There is a team called ${clean} already.`);
  return clean;
}

export function addTeam(db: Database, by: Doer, name: string) {
  administer(by.access, "people:manage");
  const team = { id: crypto.randomUUID(), name: freeName(db, name) };
  db.query("INSERT INTO team (id, org_id, name) VALUES (?, ?, ?)").run(team.id, ORG, team.name);
  return team;
}

export function renameTeam(db: Database, by: Doer, id: string, name: string) {
  administer(by.access, "people:manage");
  const before = teamNamed(db, id);
  const after = { id, name: freeName(db, name, id) };
  db.query("UPDATE team SET name = ? WHERE id = ?").run(after.name, id);
  return { before, after };
}

/** The access it gave ends with it. */
export function removeTeam(db: Database, by: Doer, id: string) {
  administer(by.access, "people:manage");
  const team = teamNamed(db, id);
  db.query("DELETE FROM team WHERE id = ?").run(id);
  return team;
}

/** Joining gives everything the team has, so whoever adds someone must be able to give that. */
export function joinTeam(db: Database, by: Doer, id: string, user: string) {
  administer(by.access, "people:manage");
  const team = teamNamed(db, id);
  for (const gift of giftsOf(db, { team: id })) checkGift(db, by, "person", gift);
  if (!db.query("SELECT 1 FROM user WHERE id = ?").get(user)) throw new HttpError(404, "This person does not exist.");
  db.query("INSERT OR IGNORE INTO team_member (team_id, user_id) VALUES (?, ?)").run(id, user);
  return team;
}

export function leaveTeam(db: Database, by: Doer, id: string, user: string) {
  administer(by.access, "people:manage");
  const team = teamNamed(db, id);
  db.query("DELETE FROM team_member WHERE team_id = ? AND user_id = ?").run(id, user);
  return team;
}
