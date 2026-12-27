import { type Reading, reading } from "../access/reading.ts";
import { DEFAULT_PROJECT, projectNamed } from "../access/store.ts";
import { authDb } from "./auth-db.ts";

const FIRST = { id: DEFAULT_PROJECT, dataKey: "" };

/** All of one project. The first one is known before the accounts database exists, as when a command runs alone. */
export const allOf = (id: string): Reading => {
  const project = id === DEFAULT_PROJECT ? FIRST : projectNamed(authDb, id);
  return project ? { project, environments: null, people: "shown" } : "nothing";
};

/** Vigie's own work for one project, such as checking an alert: it reads that project and no other. */
export const forProject = <T>(id: string, run: () => T): T => reading(allOf(id), run);
