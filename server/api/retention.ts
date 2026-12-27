import { allow } from "../access/door.ts";
import { changeRetention, projectToRun } from "../access/projects.ts";
import { type Retention } from "../access/store.ts";
import { audit, changed } from "../state/audit.ts";
import { authDb } from "../state/auth-db.ts";
import { readFromTables, storedBy } from "../state/retention.ts";
import { type Actor } from "./http.ts";

/** How long a project keeps each kind of telemetry, and what that takes on disk. */
export async function retentionOf(project: string, actor: Actor) {
  allow(actor.access, "project:manage", { project });
  await readFromTables();
  const { retention, dataKey } = projectToRun(authDb, project);
  return (await storedBy(dataKey)).map((each) => ({ ...each, days: retention[each.kind] }));
}

export async function editRetention({ project, ...days }: Partial<Retention> & { project: string }, actor: Actor) {
  allow(actor.access, "project:manage", { project });
  await readFromTables();
  const { before, after } = changeRetention(authDb, actor, project, days);
  audit(actor, "Changed how long data is kept", { target: { type: "project", id: project, name: projectToRun(authDb, project).name }, permission: "project:manage", at: { project }, changes: changed(before, after) });
  return after;
}
