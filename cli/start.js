#!/usr/bin/env node
// Vigie runs on Bun. A machine that has only Node gets it from npm, once, and keeps it in npm's own cache.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";

if (process.versions.bun) await import("./vigie.ts");
else {
  const { devEngines, engines } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  const [major, minor] = engines.bun.match(/\d+/g).map(Number);
  const own = spawnSync("bun", ["--version"], { encoding: "utf8" }).stdout?.split(".").map(Number);
  const works = own && (own[0] > major || (own[0] === major && own[1] >= minor));
  const bun = works ? "bun" : fetched(devEngines.packageManager.version);
  if (!bun) {
    console.error(`Vigie needs Bun ${major}.${minor} or later, and npm could not fetch it. To install it: https://bun.sh`);
    process.exit(1);
  }
  process.exit(spawnSync(bun, [fileURLToPath(new URL("vigie.ts", import.meta.url)), ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 1);
}

/** Asked from a folder of nobody: npm refuses to run in a project that says it uses pnpm. */
function fetched(version) {
  const { status, stdout } = spawnSync("npm", ["exec", "--yes", `--package=bun@${version}`, "--", "bun", "-p", "process.execPath"], { cwd: tmpdir(), encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], shell: process.platform === "win32" });
  return status === 0 ? stdout.trim().split("\n").at(-1) : undefined;
}
