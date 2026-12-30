import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Answer } from "./child.ts";
import { type Reading } from "./reader.ts";

/** Enough to run, and none of the secrets of whoever runs this. */
const ENVIRONMENT = ["PATH", "HOME", "TMPDIR", "TEMP", "SystemRoot", "LANG", "TZ"];

/** What starts the reader: this program again when it is one file, or the file beside this one. */
function command(): string[] {
  // What was built into one file is found beside this one too, and is nothing that can be started.
  if ((globalThis as { Bun?: { isStandaloneExecutable?: boolean } }).Bun?.isStandaloneExecutable) return ["read-definitions"];
  const beside = ["child.ts", "child.js", "definitions/child.js"].map((name) => fileURLToPath(new URL(name, import.meta.url))).find((path) => existsSync(path));
  if (!beside) throw new Error("The program that reads definitions is not beside this one. Install @vigiejs/cli again.");
  return [..."Deno" in globalThis ? ["run", "--allow-all"] : [], beside];
}

/** Reads files and folders of definitions, in a process of its own: what an app does while it is imported never touches this one. */
export async function load(at: string | readonly string[]): Promise<Reading> {
  // An app prints what it likes while it is read, so the answer has a file to itself.
  const folder = mkdtempSync(join(tmpdir(), "vigie-"));
  const into = join(folder, "read.json");
  try {
    const errors: string[] = [];
    await new Promise<void>((resolve, reject) => {
      const reader = spawn(process.execPath, [...command(), JSON.stringify([at].flat().map((one) => realpathSync(one))), into], {
        env: Object.fromEntries(ENVIRONMENT.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))),
        stdio: ["ignore", "ignore", "pipe"],
      });
      reader.stderr.setEncoding("utf8").on("data", (said: string) => errors.push(said));
      reader.on("error", reject).on("close", () => resolve());
    });
    if (!existsSync(into)) throw new Error(`Reading them stopped halfway. ${errors.join("").trim().split("\n").at(-1) ?? ""}`.trim());
    const answer = JSON.parse(readFileSync(into, "utf8")) as Answer;
    if ("failed" in answer) throw new Error(answer.failed);
    return answer.reading;
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
