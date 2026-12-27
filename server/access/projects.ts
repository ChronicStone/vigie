import { type Database } from "bun:sqlite";
import { HttpError } from "../lib/http-error.ts";
import { can, reach } from "./can.ts";
import { administer, allow } from "./door.ts";
import { labelFor } from "./environment-words.ts";
import { DEFAULT_PROJECT, ORG, type Retention } from "./store.ts";
import { type Access, type Doer } from "./types.ts";

export type Environment = { key: string; label: string; protected: boolean };
/** A project as someone sees it: with the environments they may read, in the order chosen for it. */
export type OpenProject = { id: string; slug: string; name: string; environments: Environment[] };

/** Every project someone may read. The first one is where they land. */
export function projectsFor(db: Database, access: Access): OpenProject[] {
  const scopes = reach(access, "telemetry:read");
  const projects = db.query<Omit<OpenProject, "environments">, [string]>("SELECT id, slug, name FROM project WHERE archived_at IS NULL ORDER BY id != ?, name").all(DEFAULT_PROJECT);
  const environments = db.query<{ key: string; label: string; protected: number }, [string]>("SELECT key, label, protected FROM environment WHERE project_id = ? ORDER BY position, key");
  return projects.flatMap((project) => {
    const here = scopes.filter((scope) => scope.project === null || scope.project === project.id);
    if (!here.length) return [];
    const mayRead = (key: string) => here.some((scope) => scope.environments?.has(key) ?? true);
    return [{ ...project, environments: environments.all(project.id).filter(({ key }) => mayRead(key)).map((row) => ({ ...row, protected: Boolean(row.protected) })) }];
  });
}

/** What the first project is called until someone names it. "Default" is what it was called before. */
const UNNAMED = "Your app";
const isUnnamed = `id = '${DEFAULT_PROJECT}' AND name IN ('Default', '${UNNAMED}')`;
/** The first project takes the name of the app, as the settings give it, as long as nobody chose one. */
export const nameFirstProject = (db: Database, name?: string) => void db.query(`UPDATE project SET name = ? WHERE ${isUnnamed}`).run(name?.trim() || UNNAMED);

/** Environments named by the server's settings. One the project has already keeps its name and place. */
export function addEnvironments(db: Database, project: string, keys: readonly string[]) {
  const add = db.query("INSERT OR IGNORE INTO environment (project_id, key, label, position) SELECT ?1, ?2, ?3, coalesce(max(position), -1) + 1 FROM environment WHERE project_id = ?1");
  db.transaction(() => {
    for (const key of keys) add.run(project, key, labelFor(key));
  })();
}

/** A project as those who run it see it. `dataKey` is the name its telemetry carries, which never changes. */
export type RunProject = { id: string; slug: string; name: string; dataKey: string; agents: "off" | "read" | "write"; retention: Retention; archived: boolean; canArchive: boolean; environments: (Environment & { seenOnly: boolean })[] };
type ProjectRow = Omit<RunProject, "retention" | "archived" | "canArchive" | "environments"> & { retention: string; archivedAt: number | null };
const PROJECT = "SELECT id, slug, name, data_key AS dataKey, agents, retention, archived_at AS archivedAt FROM project";

function describe(db: Database, { retention, archivedAt, ...row }: ProjectRow): RunProject {
  const environments = db.query<{ key: string; label: string; protected: number; seenOnly: number }, [string]>("SELECT key, label, protected, seen_only AS seenOnly FROM environment WHERE project_id = ? ORDER BY position, key").all(row.id);
  return { ...row, retention: JSON.parse(retention) as Retention, archived: archivedAt !== null, canArchive: row.id !== DEFAULT_PROJECT, environments: environments.map((each) => ({ ...each, protected: Boolean(each.protected), seenOnly: Boolean(each.seenOnly) })) };
}
export function projectToRun(db: Database, id: string) {
  const row = db.query<ProjectRow, [string]>(`${PROJECT} WHERE id = ?`).get(id);
  if (!row) throw new HttpError(404, "This project does not exist.");
  return describe(db, row);
}

/** The projects someone may change. Archived ones are for whoever may bring them back. */
export const projectsToRun = (db: Database, access: Access) =>
  db.query<ProjectRow, [string]>(`${PROJECT} ORDER BY archived_at IS NOT NULL, id != ?, name`).all(DEFAULT_PROJECT)
    .filter(({ id, archivedAt }) => (archivedAt === null ? can(access, "project:manage", { project: id }) : can(access, "projects:create")))
    .map((row) => describe(db, row));

const nameOf = (name: string, what: string) => {
  if (!name.trim()) throw new HttpError(400, `Give the ${what} a name.`);
  return name.trim();
};
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** It starts with the environments of the first project, because one company's applications usually share them. */
export function createProject(db: Database, by: Doer, input: { name: string; slug: string }) {
  administer(by.access, "projects:create");
  const name = nameOf(input.name, "project");
  const slug = input.slug.trim();
  if (!SLUG.test(slug) || slug.length > 40) throw new HttpError(400, "The short name is in addresses: small letters, numbers and dashes, 40 at most.");
  if (db.query("SELECT 1 FROM project WHERE slug = ?1 OR id = ?1 OR data_key = ?1").get(slug)) throw new HttpError(409, `The short name ${slug} is taken, perhaps by an archived project.`);
  const id = crypto.randomUUID();
  db.transaction(() => {
    db.query("INSERT INTO project (id, org_id, slug, name, data_key, retention, agents, created_at) SELECT ?, ?, ?, ?, ?, retention, agents, ? FROM project WHERE id = ?").run(id, ORG, slug, name, slug, Date.now(), DEFAULT_PROJECT);
    db.query("INSERT INTO environment (project_id, key, label, protected, position) SELECT ?, key, label, protected, position FROM environment WHERE project_id = ? AND NOT seen_only").run(id, DEFAULT_PROJECT);
  })();
  return projectToRun(db, id);
}

export type ProjectChange = { name?: string; agents?: RunProject["agents"] };
export function changeProject(db: Database, by: Doer, id: string, { name, agents }: ProjectChange) {
  allow(by.access, "project:manage", { project: id });
  const before = projectToRun(db, id);
  db.query("UPDATE project SET name = ?, agents = ? WHERE id = ?").run(name === undefined ? before.name : nameOf(name, "project"), agents ?? before.agents, id);
  return { before, after: projectToRun(db, id) };
}

const LONGEST_KEPT = 3650;
/** Days to keep, by kind. Shorter ones take effect with the next hourly pass, and what that deletes is gone. */
export function changeRetention(db: Database, by: Doer, id: string, days: Partial<Retention>) {
  allow(by.access, "project:manage", { project: id });
  const before = projectToRun(db, id).retention;
  const after: Retention = { traces: days.traces ?? before.traces, metrics: days.metrics ?? before.metrics, logs: days.logs ?? before.logs, summaries: days.summaries ?? before.summaries };
  if (Object.values(after).some((each) => !Number.isInteger(each) || each < 1 || each > LONGEST_KEPT)) throw new HttpError(400, `Keep it for 1 to ${LONGEST_KEPT} days, in whole days.`);
  db.query("UPDATE project SET retention = ? WHERE id = ?").run(JSON.stringify(after), id);
  return { before, after };
}

/** Its keys stop working and its data stays until it is too old. It can come back. */
export function archiveProject(db: Database, by: Doer, id: string, archived: boolean) {
  administer(by.access, "projects:create");
  const project = projectToRun(db, id);
  if (!project.canArchive) throw new HttpError(409, "The first project stays: telemetry that names no project goes there.");
  db.query("UPDATE project SET archived_at = ? WHERE id = ?").run(archived ? Date.now() : null, id);
  return project;
}

/** Two environments with one name on screen cannot be told apart. */
function ownLabel({ name, environments }: RunProject, key: string, label: string) {
  const other = environments.find((each) => each.key !== key && each.label.toLowerCase() === label.toLowerCase());
  if (other) throw new HttpError(409, `${name} already calls ${other.key} ${other.label}.`);
  return label;
}

/** What the application calls it is in every event, so only its label can change. */
export function createEnvironment(db: Database, by: Doer, id: string, input: { key: string; label: string; protected: boolean }) {
  allow(by.access, "project:manage", { project: id });
  const project = projectToRun(db, id);
  const { environments, name } = project;
  const key = input.key.trim();
  if (!/^[\w.-]{1,60}$/.test(key)) throw new HttpError(400, "Write it as the application sends it: letters, numbers, dots and dashes.");
  if (environments.some((each) => each.key === key && !each.seenOnly)) throw new HttpError(409, `${name} has ${key} already.`);
  const position = environments.length;
  db.query("INSERT INTO environment (project_id, key, label, protected, position) VALUES (?1, ?2, ?3, ?4, ?5) ON CONFLICT DO UPDATE SET label = ?3, protected = ?4, seen_only = 0").run(id, key, ownLabel(project, key, input.label.trim() || labelFor(key)), input.protected ? 1 : 0, position);
  return projectToRun(db, id);
}

export function changeEnvironment(db: Database, by: Doer, id: string, key: string, change: { label?: string; protected?: boolean }) {
  allow(by.access, "project:manage", { project: id });
  const project = projectToRun(db, id);
  const before = project.environments.find((each) => each.key === key);
  if (!before) throw new HttpError(404, "This environment does not exist.");
  const after = { ...before, label: change.label === undefined ? before.label : ownLabel(project, key, nameOf(change.label, "environment")), protected: change.protected ?? before.protected };
  db.query("UPDATE environment SET label = ?, protected = ? WHERE project_id = ? AND key = ?").run(after.label, after.protected ? 1 : 0, id, key);
  return { before, after };
}
