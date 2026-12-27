import { registry } from "../extensions/index.ts";
import { db } from "../state/db.ts";
import { readable } from "../state/readable.ts";
import { audit } from "../state/audit.ts";
import type { Actor } from "./http.ts";
import { toChange, toCreate } from "./place.ts";

export type SavedView = { id: string; name: string; scope: string; filter: string };

/** The searches of a list kept under a name, by this team or written in its code. */
export const savedViews = (scope: string): SavedView[] => [
  ...registry.views.filter((view) => view.scope === scope).map((view) => ({ id: `code:${view.id}`, name: view.name, scope: view.scope, filter: view.filter })),
  ...readable().query<SavedView, [string]>("SELECT id, name, scope, filter FROM saved_views WHERE scope = ? ORDER BY name").all(scope),
];

export function addSavedView(input: Omit<SavedView, "id">, actor: Actor) {
  const project = toCreate(actor, "telemetry:read", "saved_views");
  const id = crypto.randomUUID();
  db.query("INSERT INTO saved_views (id, project_id, name, scope, filter) VALUES (?, ?, ?, ?, ?)").run(id, project, input.name, input.scope, input.filter);
  return { id };
}

/** Also what Explore keeps. Those written in code have no row here: they leave with their file. */
export function dropSavedView({ id }: { id: string }, actor: Actor) {
  const { name, project_id: project } = toChange<{ project_id: string; name: string }>(actor, "telemetry:read", "saved_views", id);
  db.query("DELETE FROM saved_views WHERE id = ?").run(id);
  audit(actor, "Deleted a saved search", { target: { type: "saved view", id, name }, permission: "telemetry:read", at: { project } });
  return { ok: true };
}
