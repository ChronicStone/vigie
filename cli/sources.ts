import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";

const CODE = /\.[cm]?[jt]sx?$/;
/** Files that hold code among other things. Nothing here writes in them. */
export const AROUND_CODE = /\.(?:vue|svelte|astro)$/;
const MADE = new Set(["node_modules", "dist", "build", "coverage", "vendor"]);

/** The code that people wrote in a folder: what git knows, or what is there without what was made. */
export function sourcesIn(folder: string, which = CODE): string[] {
  const { status, stdout } = spawnSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: folder, encoding: "utf8", maxBuffer: 1 << 28 });
  const all = status === 0 ? stdout.split("\0") : walk(folder);
  return all.filter((name) => which.test(name) && !name.split("/").some((part) => MADE.has(part))).map((name) => join(folder, name)).filter(existsSync).toSorted();
}
const walk = (folder: string, under = ""): string[] =>
  readdirSync(join(folder, under), { withFileTypes: true }).flatMap((one) => {
    const name = under ? `${under}/${one.name}` : one.name;
    return one.isDirectory() ? (MADE.has(one.name) || one.name.startsWith(".") ? [] : walk(folder, name)) : one.isFile() ? [name] : [];
  });
