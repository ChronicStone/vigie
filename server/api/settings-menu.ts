import { can, heldIn } from "../access/can.ts";
import { projectsFor, projectsToRun } from "../access/projects.ts";
import { config } from "../config.ts";
import { authDb } from "../state/auth-db.ts";
import { type Actor } from "./http.ts";
import { projectHere } from "./place.ts";

/** What the menu inside Settings needs: whose Vigie it is, a page per project, and what this person may open. */
export function settingsMenu({ access }: Actor) {
  const projects = new Map(projectsFor(authDb, access).map(({ id, slug, name }) => [id, { slug, name, archived: false }]));
  for (const { id, slug, name, archived } of projectsToRun(authDb, access)) projects.set(id, { slug, name, archived });
  return {
    company: config.appName === "your app" ? "Everyone" : config.appName,
    projects: [...projects.values()],
    canCreate: can(access, "projects:create"),
    may: heldIn(access, projectHere()),
  };
}
