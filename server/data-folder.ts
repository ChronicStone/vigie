import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

/** Vigie as somebody works on it: the package this file is in is the root of a git checkout. The executable and the package from npm are not. */
function isCheckout(from = import.meta.dir): boolean {
  for (let folder = from; dirname(folder) !== folder; folder = dirname(folder)) if (existsSync(join(folder, "package.json"))) return existsSync(join(folder, ".git"));
  return false;
}

/**
 * Where Vigie keeps its files on this machine: VIGIE_DATA_DIR, else ~/.vigie. From a checkout that default is refused: code
 * that is being written would bring the real files of whoever works here to a step that no released Vigie knows.
 */
export function localDataFolder(): string {
  const { VIGIE_DATA_DIR } = process.env;
  if (VIGIE_DATA_DIR) return resolve(VIGIE_DATA_DIR);
  const usual = join(homedir(), ".vigie");
  if (isCheckout()) throw new Error(`This Vigie runs from its source, so it does not open ${usual}, where your own data is. Set VIGIE_DATA_DIR to another folder, such as VIGIE_DATA_DIR=$(mktemp -d).`);
  return usual;
}
