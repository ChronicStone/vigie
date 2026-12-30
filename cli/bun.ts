/** The server runs on Bun. A machine that has only Node or Deno gets it from npm, once, and keeps it in npm's own cache. */
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { packageManager } from "../package.json";
import { inOrder } from "./versions.ts";

const WANTED = packageManager.replace("bun@", "");
const works = (version: string | undefined) => version !== undefined && /^\d/.test(version) && inOrder(version, WANTED) >= 0;

export function bun(): string {
  if (works(process.versions.bun)) return process.execPath;
  if (works(spawnSync("bun", ["--version"], { encoding: "utf8" }).stdout?.trim())) return "bun";
  // Asked from a folder of nobody: npm refuses to run in a project that says it uses pnpm.
  const { status, stdout } = spawnSync("npm", ["exec", "--yes", `--package=bun@${WANTED}`, "--", "bun", "-p", "process.execPath"], { cwd: tmpdir(), encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], shell: process.platform === "win32" });
  if (status !== 0) throw new Error(`The server of Vigie needs Bun ${WANTED} or later, and npm could not fetch it. To install it: https://bun.sh`);
  return stdout.trim().split("\n").at(-1)!;
}
