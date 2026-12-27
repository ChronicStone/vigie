import { DEFAULT_PROJECT } from "../access/store.ts";
import { db } from "./db.ts";

/** The first project's settings keep the names V1 gave them, so going back to V1 finds them. */
const keyFor = (project: string, name: string) => (project === DEFAULT_PROJECT ? name : `${project}/${name}`);

export const projectSetting = (project: string, name: string) => db.query<{ value: string }, [string]>("SELECT value FROM settings WHERE key = ?").get(keyFor(project, name))?.value;
export const saveProjectSetting = (project: string, name: string, value: string) =>
  void db.query("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(keyFor(project, name), value);
