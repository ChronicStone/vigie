import type { Reach } from "@server/access/reach.ts";
import { Select } from "../kit/index.ts";
import type { Project, RoleName } from "./access.ts";

const EVERY = "*";

export type Place = Pick<Reach, "project" | "environments">;
/** Which project and which of its environments. `every`: also all projects at once, those to come included. */
export function PlaceFields({ place, onChange, projects, every }: { place: Place; onChange: (place: Place) => void; projects: readonly Project[]; every?: boolean }) {
  const environments = (projects.find(({ id }) => id === place.project) ?? projects[0])?.environments ?? [];
  return (
    <>
      {projects.length > 1 && <Select label="Project" options={[...(every ? [{ value: EVERY, label: "Every project" }] : []), ...projects.map(({ id, name }) => ({ value: id, label: name }))]} value={place.project ?? EVERY} onChange={(project) => onChange({ project: project === EVERY ? null : project, environments: null })} />}
      {environments.length > 1 && <Select label="Environment" options={[{ value: EVERY, label: "Every environment" }, ...environments.map(({ key, label }) => ({ value: key, label }))]} value={place.environments?.[0] ?? EVERY} onChange={(key) => onChange({ ...place, environments: key === EVERY ? null : [key] })} />}
    </>
  );
}

/** One piece of access: which role, on what. A role of the organisation holds everywhere, so then there is nothing more to ask. */
export function ReachFields({ reach, onChange, projects, roles }: { reach: Reach; onChange: (reach: Reach) => void; projects: readonly Project[]; roles: readonly RoleName[] }) {
  const isWhole = (id: string) => roles.find((role) => role.id === id)?.level === "org";
  return (
    <>
      <Select label="Role" options={roles.map(({ id, name }) => ({ value: id, label: name }))} value={reach.role} onChange={(role) => onChange(isWhole(role) ? { role, project: null, environments: null } : { ...reach, role })} />
      {!isWhole(reach.role) && <PlaceFields place={reach} onChange={(place) => onChange({ ...reach, ...place })} projects={projects} every />}
    </>
  );
}

