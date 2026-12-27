import { Socket } from "node:net";
import { type Missing, readDefinitions } from "./reader.ts";

/** The other side of `load.ts`: one attempt, in a process with no secrets and no network. Ends as soon as it has answered. */
export async function child() {
  // A module that connects while it is read would wait for a server, or worse, find one.
  Socket.prototype.connect = function (this: Socket) {
    return this;
  };
  globalThis.fetch = (() => Promise.reject(new Error("Nothing is sent while definitions are read."))) as never;
  for (const event of ["uncaughtException", "unhandledRejection"]) process.on(event, () => {});
  process.once("message", async ({ entry, missing }: { entry: string; missing: Missing }) => {
    process.send!(await readDefinitions(entry, missing).catch((error: unknown) => ({ failed: String(error instanceof Error ? error.message : error) })), undefined, undefined, () => process.exit(0));
  });
  process.send!("ready");
}

if (import.meta.main) await child();
