import { type Database } from "bun:sqlite";
import { type Gift, give, keepingAnOwner, take } from "./grants.ts";
import { type Doer } from "./types.ts";

/** A role on some places, as a screen writes it. `project: null` is every project, those to come included. */
export type Reach = { role: string; project: string | null; environments: string[] | null };
export type Reaching = { person: string } | { team: string };

export const giftOf = ({ role, project, environments }: Reach): Gift => ({ role, on: { project, environments: environments && new Set(environments) } });
const said = ({ role, project, environments }: Reach) => JSON.stringify([role, project, environments?.toSorted() ?? null]);

/** What was given by hand. What comes from a team or from the company's directory is not in it. */
export const reachOf = (db: Database, to: Reaching) =>
  db.query<Omit<Reach, "environments"> & { id: string; environments: string | null }, [string]>(`SELECT id, role_id AS role, project_id AS project, environments FROM access_grant WHERE ${"person" in to ? "user_id" : "team_id"} = ? AND source IN ('manual', 'v1') ORDER BY created_at`)
    .all("person" in to ? to.person : to.team)
    .map(({ environments, ...grant }) => ({ ...grant, environments: environments === null ? null : (JSON.parse(environments) as string[]) }));

/** Makes it exactly this, all at once or not at all. What does not change is not given again, so it keeps its date and who gave it. */
export function setReach(db: Database, by: Doer, to: Reaching, wanted: readonly Reach[]) {
  const before = reachOf(db, to);
  const next = new Map(wanted.map((reach) => [said(reach), reach]));
  keepingAnOwner(db, () => {
    for (const grant of before) if (!next.has(said(grant))) take(db, by, grant.id);
    for (const [key, reach] of next) if (!before.some((grant) => said(grant) === key)) give(db, by, "person" in to ? { user: to.person } : { team: to.team }, giftOf(reach));
  });
  return before;
}

/** The role a person holds by hand in one place, or null for none. What they hold in other places, other projects and through a team stays. */
export const setPlace = (db: Database, by: Doer, user: string, { role, project, environments }: Omit<Reach, "role"> & { role: string | null }) =>
  keepingAnOwner(db, () => {
    const place = said({ role: "", project, environments });
    const before = reachOf(db, { person: user }).filter((grant) => said({ ...grant, role: "" }) === place);
    if (role !== null && !before.some((grant) => grant.role === role)) give(db, by, { user }, giftOf({ role, project, environments }));
    for (const grant of before) if (grant.role !== role) take(db, by, grant.id);
    return before.map((grant) => grant.role);
  });
