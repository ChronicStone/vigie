import { writeFileSync } from "node:fs";
import { Socket } from "node:net";
import { type Reading, readDefinitions } from "./reader.ts";

export type Answer = { reading: Reading } | { failed: string };

/** The other side of `load.ts`: a process with no secrets and no network. Ends as soon as it has answered. */
export async function child([entry, into] = process.argv.slice(-2) as [string, string]) {
  // A module that connects while it is read would wait for a server, or worse, find one.
  Socket.prototype.connect = function (this: Socket) {
    return this;
  };
  globalThis.fetch = (() => Promise.reject(new Error("Nothing is sent while definitions are read."))) as never;
  for (const event of ["uncaughtException", "unhandledRejection"]) process.on(event, () => {});
  const answer: Answer = await readDefinitions(JSON.parse(entry) as string[]).then(
    (reading) => ({ reading }),
    (error: unknown) => ({ failed: String(error instanceof Error ? error.message : error) }),
  );
  writeFileSync(into, JSON.stringify(answer));
  process.exit(0);
}

if (import.meta.main) await child();
