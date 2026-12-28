import { config } from "../config.ts";
import { normalizeEnvironment } from "../ingest/normalize.ts";
import { HttpError } from "../lib/http-error.ts";
import { authDb } from "../state/auth-db.ts";

const of = (project: string) => authDb.query<{ key: string; label: string }, [string]>("SELECT key, label FROM environment WHERE project_id = ? ORDER BY position, key").all(project);
const read = (project: string, said: string, fallback: string) =>
  of(project).find(({ label }) => label.toLowerCase() === said.trim().toLowerCase())?.key ?? normalizeEnvironment(said.trim(), { environments: [...new Set([...of(project).map(({ key }) => key), ...config.environments])], fallback });

/** Where something that is written goes: with what the app itself sends under that name. "production" is PRD, and a name nobody knows is filed as its telemetry is. */
export const environmentOf = (project: string, said: string | undefined) => (said?.trim() ? read(project, said, config.ingest.defaultEnvironment) : undefined);

/** Where something is read. An answer about another environment than the one that was asked for would be believed, so a name nobody knows is refused. */
export function environmentRead(project: string, said: string) {
  const key = read(project, said, "");
  if (!key) throw noEnvironment(project, said);
  return key;
}
export const noEnvironment = (project: string, said: string) => new HttpError(400, `There is no environment "${said}" here. There is ${of(project).map(({ key, label }) => (key === label ? key : `${key} (${label})`)).join(", ")}.`);
/** The one of this project that is called so. One that only the server knows is on none of its pages. */
export const environmentIn = (project: string, said: string) => of(project).find(({ key }) => key === read(project, said, ""))?.key;
