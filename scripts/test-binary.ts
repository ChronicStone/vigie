/** Builds the executable, then runs the integration suite against it. Needs CLICKHOUSE_URL, like the suite itself. */
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const run = async (command: string[], env: Record<string, string> = {}) => {
  const code = await Bun.spawn(command, { cwd: root, env: { ...process.env, ...env }, stdio: ["ignore", "inherit", "inherit"] }).exited;
  if (code !== 0) process.exit(code);
};

await run([process.execPath, "scripts/build-binary.ts"]);
await run([process.execPath, "run", "test:integration"], { VIGIE_BIN: "dist/vigie" });
