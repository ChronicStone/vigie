import { seal, unseal } from "../lib/seal.ts";
import { db } from "./db.ts";

/** Where each project speaks on GitHub, and what it said there. */
export type GithubApp = { app: number; name: string; address: string; key: string };
export type GithubProject = { project_id: string; installation: number; repository_id: number; repository: string; private: number; verdict: number; proof: number; block: number; connected_by: string; connected_at: number; problem: string | null; problem_at: number | null };
export type GithubRelease = { project_id: string; version: string; state: "waiting" | "done"; worse: number; at: number };
export type GithubPull = { project_id: string; number: number; version: string; head: string; check_id: number | null; verdict: string; said_at: number | null };
export type GithubFix = { project_id: string; number: number; issue: string; released_at: number; version: string; state: "waiting" | "holds" | "came back"; says: string };

export function githubApp(): GithubApp | null {
  const row = db.query<GithubApp, []>("SELECT app, name, address, key FROM github_app").get();
  const key = row && unseal("github", row.key);
  return key ? { ...row, key } : null;
}
/** There is an App, and its key was sealed with another secret of this server: Vigie can no longer speak for it. */
export const isAppLost = () => githubApp() === null && db.query("SELECT 1 FROM github_app").get() !== null;
export const saveApp = ({ app, name, address, key }: GithubApp, by: string, now = Date.now()) =>
  void db.query("INSERT OR REPLACE INTO github_app (id, app, name, address, key, created_by, created_at) VALUES (1, ?, ?, ?, ?, ?, ?)").run(app, name, address, seal("github", key), by, now);

export const githubOf = (project: string) => db.query<GithubProject, [string]>("SELECT * FROM github_project WHERE project_id = ?").get(project);
export const githubProjects = () => db.query<GithubProject, []>("SELECT * FROM github_project").all();

type Chosen = Pick<GithubProject, "installation" | "repository_id" | "repository" | "private">;
/** Another repository starts afresh: what was said in the first one stays there. */
export function saveRepository(project: string, { installation, repository_id, repository, private: isPrivate }: Chosen, by: string, now = Date.now()) {
  if (githubOf(project)?.repository_id !== repository_id) forgetSaid(project);
  db.query(
    `INSERT INTO github_project (project_id, installation, repository_id, repository, private, connected_by, connected_at) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET installation = excluded.installation, repository_id = excluded.repository_id, repository = excluded.repository, private = excluded.private, connected_by = excluded.connected_by, connected_at = excluded.connected_at, problem = NULL, problem_at = NULL`,
  ).run(project, installation, repository_id, repository, isPrivate, by, now);
}
export function changeProject(project: string, change: Partial<Pick<GithubProject, "installation" | "repository" | "private" | "verdict" | "proof" | "block" | "problem" | "problem_at">>) {
  const names = Object.keys(change);
  if (names.length) db.query(`UPDATE github_project SET ${names.map((name) => `${name} = ?`).join(", ")} WHERE project_id = ?`).run(...Object.values(change), project);
}
const forgetSaid = (project: string) => ["github_release", "github_pull", "github_comment", "github_fix"].forEach((table) => db.query(`DELETE FROM ${table} WHERE project_id = ?`).run(project));
/** The App goes with the last project that used it. */
export const disconnect = (project: string) =>
  db.transaction(() => {
    forgetSaid(project);
    db.query("DELETE FROM github_project WHERE project_id = ?").run(project);
    db.query("DELETE FROM github_app WHERE NOT EXISTS (SELECT 1 FROM github_project)").run();
  })();

export const knownReleases = (project: string) => db.query<GithubRelease, [string]>("SELECT * FROM github_release WHERE project_id = ?").all(project);
export const saveRelease = (project: string, version: string, state: GithubRelease["state"], at: number, worse = 0) =>
  void db.query("INSERT INTO github_release (project_id, version, state, worse, at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(project_id, version) DO UPDATE SET state = excluded.state, worse = excluded.worse").run(project, version, state, worse, at);

export const pullsOf = (project: string, version: string) => db.query<GithubPull, [string, string]>("SELECT * FROM github_pull WHERE project_id = ? AND version = ? ORDER BY number").all(project, version);
/** What each release that carried it changed, the first one first. */
export const verdictsOn = (project: string, number: number) => db.query<{ verdict: string }, [string, number]>("SELECT verdict FROM github_pull WHERE project_id = ? AND number = ? AND verdict != '' ORDER BY rowid").all(project, number).map(({ verdict }) => verdict);
export const savePull = (project: string, { number, version, head }: Pick<GithubPull, "number" | "version" | "head">) =>
  void db.query("INSERT OR REPLACE INTO github_pull (project_id, version, number, head) VALUES (?, ?, ?, ?)").run(project, version, number, head);
export function changePull({ project_id, version, number }: GithubPull, change: Partial<Pick<GithubPull, "check_id" | "verdict" | "said_at">>) {
  db.query(`UPDATE github_pull SET ${Object.keys(change).map((name) => `${name} = ?`).join(", ")} WHERE project_id = ? AND version = ? AND number = ?`).run(...Object.values(change), project_id, version, number);
}
export const commentOn = (project: string, number: number) => db.query<{ id: number; body: string }, [string, number]>("SELECT id, body FROM github_comment WHERE project_id = ? AND number = ?").get(project, number);
export function saveComment(project: string, number: number, id: number, body: string, now: number) {
  db.query("INSERT OR REPLACE INTO github_comment (project_id, number, id, body) VALUES (?, ?, ?, ?)").run(project, number, id, body);
  db.query("UPDATE github_pull SET said_at = ? WHERE rowid = (SELECT max(rowid) FROM github_pull WHERE project_id = ? AND number = ?)").run(now, project, number);
}
export const lastSaid = (project: string) => db.query<GithubPull, [string]>("SELECT * FROM github_pull WHERE project_id = ? AND said_at IS NOT NULL ORDER BY said_at DESC, number DESC LIMIT 1").get(project);

export const saveFix = ({ project_id, number, issue, released_at, version }: Omit<GithubFix, "state" | "says">) =>
  void db.query("INSERT INTO github_fix (project_id, number, issue, released_at, version) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING").run(project_id, number, issue, released_at, version);
export const fixesSince = (project: string, since: number) => db.query<GithubFix, [string, number]>("SELECT * FROM github_fix WHERE project_id = ? AND released_at >= ?").all(project, since);
export const fixesOf = (project: string, number: number) => db.query<GithubFix, [string, number]>("SELECT * FROM github_fix WHERE project_id = ? AND number = ? ORDER BY issue").all(project, number);
export const changeFix = ({ project_id, number, issue }: Pick<GithubFix, "project_id" | "number" | "issue">, { state, says }: Pick<GithubFix, "state" | "says">) =>
  void db.query("UPDATE github_fix SET state = ?, says = ? WHERE project_id = ? AND number = ? AND issue = ?").run(state, says, project_id, number, issue);
