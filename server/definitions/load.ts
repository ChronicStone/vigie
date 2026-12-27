import { realpathSync } from "node:fs";
import { join } from "node:path";
import { type Attempt, type Missing, type Reading } from "./reader.ts";

export type Loaded = Reading & {
  /** What could not be read without starting the app, and what it said. Harmless unless a definition points at it. */
  stoodIn: Missing;
};

/**
 * Reads a file or a folder of definitions, in a process of its own: what an app does while it is imported never touches
 * this one, and each attempt starts clean. Every attempt learns which modules cannot be read without the app.
 */
export async function load(at: string): Promise<Loaded> {
  const entry = realpathSync(at);
  const missing: Missing = {};
  for (let attempt = 0; attempt < 40; attempt++) {
    const answer = await ask(entry, missing);
    if ("failed" in answer) throw new Error(answer.failed);
    if ("reading" in answer) return { ...answer.reading, stoodIn: missing };
    const before = Object.keys(missing).length;
    Object.assign(missing, answer.stopped);
    if (Object.keys(missing).length === before) break;
  }
  throw new Error(`These files cannot be read: ${Object.keys(missing).join(", ")}`);
}

const COMMAND = Bun.isStandaloneExecutable ? [process.execPath, "read-definitions"] : [process.execPath, join(import.meta.dir, "child.ts")];
/** Enough to run, and none of this server's secrets. */
const ENVIRONMENT = ["PATH", "HOME", "TMPDIR", "TEMP", "SystemRoot", "LANG", "TZ"];

function ask(entry: string, missing: Missing): Promise<Attempt | { failed: string }> {
  return new Promise((resolve) => {
    const errors: string[] = [];
    const reader = Bun.spawn(COMMAND, {
      env: Object.fromEntries(ENVIRONMENT.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : []))),
      stdio: ["ignore", "ignore", "pipe"],
      ipc: (message, self) => (message === "ready" ? self.send({ entry, missing }) : resolve(message as Attempt)),
      onExit: () => resolve({ failed: `Reading them stopped halfway. ${errors.join("").trim().split("\n").at(-1) ?? ""}`.trim() }),
    });
    void (async () => {
      for await (const chunk of reader.stderr) errors.push(new TextDecoder().decode(chunk));
    })();
  });
}
