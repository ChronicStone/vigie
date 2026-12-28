import { getMigrations } from "better-auth/db/migration";
import { upgradeAccess } from "../../server/access/upgrade.ts";
import { addEnvironments } from "../../server/access/projects.ts";
import { localAccess } from "../../server/access/can.ts";
import { auth, authDb } from "../../server/auth.ts";
import { type Comer } from "../../server/state/audit.ts";

/** The accounts database as a new server has it on its first start, without needing ClickHouse to list environments. `more`: those that it was told of beside them. */
export async function startAccounts(more: readonly string[] = []) {
  await upgradeAccess(authDb, {
    identity: async () => (await getMigrations(auth.options)).runMigrations(),
    describeV1: async () => ({ environments: [{ key: "PRD", label: "Prod", protected: true }, { key: "STG", label: "Test", protected: false }], tokens: [] }),
  });
  addEnvironments(authDb, "default", more);
}

/** A second project, whose telemetry carries its own name. It has the environments of the first one, as one made in Settings has, or its own. */
export function addProject(id: string, environments?: string[]) {
  authDb.query("INSERT OR IGNORE INTO project (id, org_id, slug, name, data_key, retention, agents, created_at) SELECT ?, org_id, ?, ?, ?, retention, agents, 0 FROM project WHERE id = 'default'").run(id, id, id, id);
  if (environments) addEnvironments(authDb, id, environments);
  else authDb.query("INSERT OR IGNORE INTO environment (project_id, key, label, protected, position) SELECT ?, key, label, protected, position FROM environment WHERE project_id = 'default'").run(id);
  return id;
}

export const owner: Comer = { name: "Ada", through: "app", access: localAccess() };
