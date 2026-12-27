import { allow, enter, visit } from "../access/door.ts";
import { type ProjectPermission } from "../access/permissions.ts";
import { nowReading, reading, readingOf } from "../access/reading.ts";
import { labelOf } from "../access/environment-words.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { type Doer } from "../access/types.ts";
import { config } from "../config.ts";
import { HttpError } from "../lib/http-error.ts";
import { authDb } from "../state/auth-db.ts";
import { readable } from "../state/readable.ts";

type Row = { project_id: string; environment?: string | null };
/** What the right to change something must cover: its environment, the whole project, or any part of the project. */
type Needs = "environment" | "project" | "part";

/** What people change in a project, by table. */
const THINGS = {
  issues: { name: "issue", key: "fingerprint", needs: "environment" },
  alerts: { name: "alert", key: "id", needs: "environment", environment: config.alertEnvironment },
  // Muting one service's errors is for its environment, muting them everywhere is for the project.
  mute_rules: { name: "mute", key: "id", needs: "environment" },
  channels: { name: "channel", key: "id", needs: "project" },
  heartbeats: { name: "heartbeat", key: "id", needs: "environment" },
  monitors: { name: "address", key: "id", needs: "project" },
  production_rules: { name: "limit", key: "id", needs: "project" },
  status_incidents: { name: "incident", key: "id", needs: "project" },
  // Which environment it acts in is in its filter, and is asked when it starts.
  bulk_actions: { name: "bulk action", key: "id", needs: "part" },
  // These only say what to look at. What each person then sees is limited for them.
  dashboards: { name: "dashboard", key: "id", needs: "part" },
  made_metric: { name: "metric", key: "id", needs: "part" },
  saved_views: { name: "saved view", key: "id", needs: "part" },
} satisfies Record<string, { name: string; key: string; needs: Needs; environment?: string }>;
export type Thing = keyof typeof THINGS;

/** The project this request is about, when it is about one. */
export const projectHere = () => {
  const what = nowReading();
  return typeof what === "string" ? undefined : what.project.id;
};

function check(by: Doer, permission: ProjectPermission, thing: Thing, row: Row) {
  const { needs, ...known }: { needs: Needs; environment?: string } = THINGS[thing];
  if (needs === "part") return void visit(by.access, permission, row.project_id);
  const environment = needs === "environment" ? (known.environment ?? row.environment) : null;
  allow(by.access, permission, { project: row.project_id, ...(environment && { environment }) });
}

/** A row someone may see and has the right to change. */
export function toChange<R extends Row>(by: Doer, permission: ProjectPermission, thing: Thing, id: string | number): R {
  const { name, key } = THINGS[thing];
  const row = readable().query<R, [string | number]>(`SELECT * FROM ${thing} WHERE ${key} = ?`).get(id);
  if (!row) throw new HttpError(404, `This ${name} does not exist.`);
  check(by, permission, thing, row);
  return row;
}

/** The project something new goes in, once it is known that this person may put it there. */
export function toCreate(by: Doer, permission: ProjectPermission, thing: Thing, environment?: string | null): string {
  const project = visit(by.access, permission, projectHere());
  check(by, permission, thing, { project_id: project, environment });
  return project;
}

/** Vigie knows one application: the first project's, in its main environment. Its database and its tasks are there. */
export const APPLICATION = { project: DEFAULT_PROJECT, environment: config.mainEnvironment };

/** An environment in the words of the pages. What events carry for it, "STG", is on no page. */
export const placeSaid = (environment: string, project = projectHere() ?? DEFAULT_PROJECT) => labelOf(authDb, project, environment);

/** A right on the application itself. */
export const onApplication = (by: Doer, permission: ProjectPermission) => allow(by.access, permission, APPLICATION);

/** Whether this is about the application: in its project, and in its environment when one is named. Another project may name its environment alike, and have a run of the same id. */
export function ofApplication(environment = APPLICATION.environment) {
  const what = nowReading();
  return (typeof what === "string" ? what === "everything" : what.project.id === APPLICATION.project) && environment === APPLICATION.environment;
}

/** Before anything is asked of the application. */
export function toAct(by: Doer, environment: string) {
  if (!ofApplication()) throw new HttpError(409, "No application is connected to this project. Nothing was changed.");
  if (!ofApplication(environment)) throw new HttpError(409, `Vigie acts only on runs of ${placeSaid(APPLICATION.environment, APPLICATION.project)}. Nothing was changed.`);
  onApplication(by, "tasks:act");
}

/** Checks a request before it runs. The environment it names counts, and without one a right on any of them is enough. */
export function admit(by: Doer, permission: ProjectPermission, environment: unknown) {
  if (typeof environment === "string") enter(by.access, permission, { project: visit(by.access, permission, projectHere()), environment });
  else visit(by.access, permission, projectHere());
}

/** SQL that this person typed. It can read any column, so it runs only where they may type it, and see who people are. */
export function typingSql<T>(by: Doer, run: () => T): T {
  const what = nowReading();
  return typeof what === "string" ? run() : reading(readingOf(by.access, what.project, "sql:run"), run);
}
