import { heardAt, type Said } from "../state/heartbeats.ts";

const PATH = /^\/hb\/([\w-]{20,60})(?:\/(start|fail|\d{1,3}))?\/?$/;

/**
 * The address a job calls when it is done: `/hb/<token>`. `/start` before it says how long it takes, `/fail` that it did
 * not work, and `/$?` hands over the exit code of a command. Any method: curl, wget and a browser all do.
 */
export function takePing(pathname: string): Response | null {
  const found = PATH.exec(pathname);
  if (!found) return null;
  const [, secret, end] = found;
  const what: Said["what"] = end === "start" ? "start" : end === undefined || Number(end) === 0 ? "ok" : "failed";
  if (heardAt(secret!, { what })) return new Response("ok\n");
  return new Response("This address leads nowhere, or its heartbeat is paused.\n", { status: 404 });
}
