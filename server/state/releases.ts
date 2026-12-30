import { enter } from "../access/door.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { environmentOf } from "../api/environment-said.ts";
import { config } from "../config.ts";
import { audit, type Comer } from "./audit.ts";
import { db } from "./db.ts";

/** What a CI knows about what it ships. */
export type MadeBy = { /** The first line of its commit. */ title?: string; commit?: string; branch?: string; author?: string; url?: string; source?: string };
type Release = { service: string; version: string; environment?: string; project?: string; madeBy?: MadeBy; /** When, for one that is said later. Never in the future. */ at?: number };

/** Declaring the same version again moves it to now, which is what a second deploy of it means. */
export function declareRelease({ service, version, madeBy = {}, at = Date.now(), ...asked }: Release, by: Comer) {
  const named = environmentOf(asked.project ?? DEFAULT_PROJECT, asked.environment);
  const { project, environment = config.mainEnvironment } = enter(by.access, "releases:write", { ...asked, environment: named });
  db.query(
    `INSERT INTO deployments (project_id, service, environment, version, at, declared_by, made_by) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id, service, environment, version) DO UPDATE SET at = max(at, excluded.at), declared_by = excluded.declared_by, made_by = excluded.made_by`,
  ).run(project, service, environment, version, Math.min(at, Date.now()), by.name, JSON.stringify(madeBy));
  audit(by, "Declared a deployment", { target: { type: "release", id: version, name: `${service} ${version}` }, permission: "releases:write", at: { project, environment } });
}
