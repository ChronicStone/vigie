import { Database } from "bun:sqlite";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
type Step = { good: boolean; says: string };

/** Runs the upgrade on a copy of the state, and says what it found. The files and ClickHouse stay as they are. */
export async function rehearse(dataDir: string, stateFile = ""): Promise<Step[]> {
  const from = (name: string) => (name === "vigie.db" && stateFile ? stateFile : join(dataDir, name));
  const files = ["vigie.db", "auth.db"].filter((name) => existsSync(from(name)));
  if (!files.length) return [{ good: false, says: `There is no Vigie in ${dataDir}. Set VIGIE_DATA_DIR to where its files are.` }];
  // Beside the files, where the upgrade itself makes its copies: in a container, /tmp is memory.
  const copy = mkdtempSync(join(dataDir, ".upgrade-check-"));
  try {
    for (const name of files) {
      const source = new Database(from(name), { readonly: true });
      source.query("VACUUM INTO ?").run(join(copy, name));
      source.close();
    }
    for (const name of ["auth-secret", "setup-code"]) if (existsSync(join(dataDir, name))) copyFileSync(join(dataDir, name), join(copy, name));
    const stepOf = (name: string) => {
      const db = new Database(join(copy, name), { readonly: true, create: false });
      const recorded = db.query("SELECT 1 FROM sqlite_master WHERE name = 'migration'").get();
      const step = recorded ? db.query<{ step: number | null }, []>("SELECT max(id) AS step FROM migration").get()!.step ?? 0 : 0;
      db.close();
      return step;
    };
    const before = new Map(files.map((name) => [name, stepOf(name)]));
    // Before anything of the server is loaded: it opens its files then.
    process.env.VIGIE_DATA_DIR = copy;
    delete process.env.VIGIE_STATE_DB;
    const warn = console.warn;
    // It would say how to go back, and there is nothing to go back from.
    console.warn = () => {};
    try {
      return [...(await onTheCopy(files, before, stepOf)), await telemetry()];
    } catch (error) {
      return [{ good: false, says: error instanceof Error ? error.message : String(error) }];
    } finally {
      console.warn = warn;
    }
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

async function onTheCopy(files: string[], before: Map<string, number>, stepOf: (name: string) => number): Promise<Step[]> {
  const { migrateAuth, authDb } = await import("../../server/auth.ts");
  const { members } = await import("../../server/access/people.ts");
  const { owners } = await import("../../server/access/store.ts");
  const { listTokens } = await import("../../server/state/tokens.ts");
  await migrateAuth();
  const upgraded = files.map((name): Step => {
    const steps = stepOf(name) - before.get(name)!;
    return { good: true, says: steps ? `${name}: ${plural(steps, "step")} to run, all of them passed on the copy` : `${name} is up to date` };
  });
  const [people, keepers, tokens] = [members(authDb).length, owners(authDb).length, listTokens().filter((token) => !token.revoked_at).length];
  return [...upgraded, { good: keepers > 0 || !people, says: `${plural(people, "account")}, ${plural(keepers, "owner")} and ${plural(tokens, "token")}, with the rights they have now` }];
}

/** ClickHouse is not copied, only asked how far it is: its own steps add columns, and run when Vigie starts. */
async function telemetry(): Promise<Step> {
  const { config } = await import("../../server/config.ts");
  const { ping } = await import("../../server/lib/clickhouse.ts");
  const { redactSecrets } = await import("../../server/lib/secrets.ts");
  const { pendingSteps } = await import("../../server/schema.ts");
  if (!(await ping())) return { good: false, says: `ClickHouse does not answer at ${redactSecrets(config.clickhouse.url)}` };
  const steps = await pendingSteps();
  return { good: true, says: steps.length ? `ClickHouse: ${plural(steps.length, "step")} to run when Vigie starts (${steps.join(", ")}). Not tried here` : "ClickHouse is up to date" };
}
