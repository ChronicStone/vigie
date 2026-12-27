/**
 * oxlint. `--types` adds the rules that read types, answered by tsrslint: a promise nobody waits for, for one. It took
 * 2 seconds and 0.8 GB when it was last measured, and tens of GB once, so it runs in CI only.
 */
import { join } from "node:path";
import { binaryPath } from "@maschwenk/tsrslint";

const root = join(import.meta.dir, "..");
const args = process.argv.slice(2);
const types = args.includes("--types");
if (types && !process.env.CI) {
  console.error("The rules that read types run in CI only: they can take a lot of memory. Run `bun run lint`.");
  process.exit(64);
}

const lint = Bun.spawn([join(root, "node_modules/.bin/oxlint"), ...(types ? ["--type-aware"] : []), ...args.filter((arg) => arg !== "--types")], {
  cwd: root,
  env: { ...process.env, ...(types ? { OXLINT_TSGOLINT_PATH: binaryPath() } : {}) },
  stdio: ["inherit", "inherit", "inherit"],
});
process.exit(await lint.exited);
