import { type Held, heldOnProject, mayTake, rolesToGive } from "../access/grants.ts";
import { roles } from "../access/own-roles.ts";
import { projectsFor } from "../access/projects.ts";
import { setPlace } from "../access/reach.ts";
import { teams } from "../access/teams.ts";
import { authDb } from "../state/auth-db.ts";
import { audit } from "../state/audit.ts";
import { HttpError, type Actor } from "./http.ts";
import { projectHere } from "./place.ts";

/** Someone, as anyone they work with knows them: not where they sign in, nor what else they may open. */
export type Known = { id: string; name: string; email: string };
/** Someone who can open the project. `held`: through what, here or everywhere. `mine`: this one may be taken back by who asks. */
export type HerePerson = Known & { isOff: boolean; held: (Held & { mine: boolean })[] };
/** One place, and the roles that may be given there by who asks. `environment: null` is the whole project. */
export type GivePlace = { environment: string | null; roles: string[] };

function here(actor: Actor) {
  const project = projectsFor(authDb, actor.access).find(({ id }) => id === projectHere());
  if (!project) throw new HttpError(404, "This project does not exist.");
  return project;
}

/** For whoever runs this project and not the company: who can open it, who could, and what may be given. */
export function projectPeople(actor: Actor) {
  const project = here(actor);
  const wide = new Map(roles(authDb).map(({ id, permissions }) => [id, permissions.length]));
  const members = new Map(teams(authDb).map(({ id, people }) => [id, people.map((one) => one.id)]));
  const held = new Map<string, HerePerson["held"]>();
  for (const grant of heldOnProject(authDb, project.id))
    for (const person of grant.holder.type === "team" ? (members.get(grant.holder.id) ?? []) : [grant.holder.id]) held.set(person, [...(held.get(person) ?? []), { ...grant, mine: mayTake(actor.access, grant) }]);
  const everyone = authDb.query<Known & { off: number }, []>("SELECT u.id, coalesce(nullif(u.name, ''), u.email) AS name, u.email, m.disabled_at IS NOT NULL AS off FROM user u LEFT JOIN member m ON m.user_id = u.id ORDER BY name").all();
  const widest = (one: HerePerson) => wide.get(one.held[0]!.role.id) ?? 0;
  const people = everyone
    .filter(({ id }) => held.has(id))
    .map(({ off, ...one }): HerePerson => ({ ...one, isOff: Boolean(off), held: held.get(one.id)!.toSorted((a, b) => wide.get(b.role.id)! - wide.get(a.role.id)!) }))
    .toSorted((a, b) => widest(b) - widest(a));
  const places = [null, ...project.environments.map(({ key }) => key)]
    .map((environment): GivePlace => ({ environment, roles: rolesToGive(authDb, actor.access, { project: project.id, environments: environment === null ? null : new Set([environment]) }).map(({ id }) => id) }))
    .filter((place) => place.roles.length > 0);
  // With one environment, the whole project is that one.
  const whole = project.environments.length === 1 && places[0]?.environment === null;
  return { me: actor.id, project, people, others: everyone.filter(({ id, off }) => !off && !held.has(id)).map(({ off: _, ...one }) => one), places: whole ? places.slice(0, 1) : places, roles: roles(authDb) };
}

/** Gives someone of the company a role in one place of this project, in the stead of the one they had there. No role takes it away. */
export function placePerson({ person, role, environments }: { person: string; role: string | null; environments: string[] | null }, actor: Actor) {
  const project = here(actor);
  const known = authDb.query<{ email: string }, [string]>("SELECT email FROM user WHERE id = ?").get(person);
  if (!known) throw new HttpError(404, "This person does not exist.");
  const before = setPlace(authDb, actor, person, { role, project: project.id, environments });
  if (role === null && !before.length) throw new HttpError(404, "This access was already taken away.");
  audit(actor, role === null ? "Took access away" : before.length ? "Changed a person's access" : "Gave access", { target: { type: "person", id: person, name: known.email }, permission: "project-access:manage", at: { project: project.id, ...(environments?.length === 1 && { environment: environments[0]! }) }, changes: { role: { before: before.join(" and ") || null, after: role } } });
  return { ok: true };
}
