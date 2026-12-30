import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

/** Vigie as somebody works on it: this file is in a git checkout. The executable is not, nor is a package that npm put in the repository of an app. */
function isCheckout(from = import.meta.dirname): boolean {
  for (let folder = from; dirname(folder) !== folder && basename(folder) !== "node_modules"; folder = dirname(folder)) if (existsSync(join(folder, ".git"))) return true;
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
