/**
 * What an app has just said when it ends without a word: an error that nobody caught, or `process.exit`. Nothing may wait
 * there, and an app is not held for us. But what is written on a socket that is open already is the system's at once, and
 * leaves though the process is gone. So one is kept open, on which nothing is said before that.
 */
import type { Socket } from "node:net";
import { builtin } from "./builtin.ts";
import { hasTimers } from "./leaving.ts";
import { weigh } from "./parts.ts";
import { quietly } from "./quietly.ts";
import { unseen } from "./unseen.ts";

/** What a socket takes at once, on every system that was tried. */
const MOST = 200_000;
/** How many are written for that: the last ones say what happened. */
export const LAST = 500;
type Left = { url: string; key?: string; path: string; /** The last ones, as a list of JSON of at most that many bytes. They are gone from where they waited. */ take(most: number): string | undefined };
type Place = { all: Set<Left>; open: Map<string, Socket> };
const place = () => {
  const here = globalThis as unknown as Record<symbol, Place | undefined>;
  const PLACE = Symbol.for("vigie@1.last-words");
  if (!here[PLACE]) {
    here[PLACE] = { all: new Set(), open: new Map() };
    process.on("exit", () => void quietly(sayThem));
  }
  return here[PLACE];
};

/** The last of these that fit, taken from where they wait. */
export function newest<Of>(waiting: Of[], write: (those: readonly Of[]) => string | undefined, most: number): string | undefined {
  for (let many = Math.min(waiting.length, LAST); many > 0; many >>= 1) {
    const text = write(waiting.slice(-many));
    if (text === undefined || weigh(text) > most) continue;
    waiting.length -= many;
    return text;
  }
  return undefined;
}

/** All that goes to one address leaves as one. */
const placeOf = ({ url, path }: Left) => `${url}${path}`;

/** What leaves so when the process ends. Gives what keeps the socket open, to be called now and then: whoever listens closes one that says nothing. */
export function lastWords(left: Left): () => void {
  if (!hasTimers() || !builtin("node:net")) return () => {};
  const { all, open } = place();
  all.add(left);
  const { protocol, hostname, port } = new URL(left.url);
  const at = placeOf(left);
  const [isSafe, name] = [protocol === "https:", hostname.replace(/^\[|\]$/g, "")];
  const keep = () => void quietly(() => {
    if (open.has(at)) return;
    const to = { host: name, port: Number(port) || (isSafe ? 443 : 80) };
    const { isIP } = builtin("node:net")!;
    const socket = unseen(() => (isSafe ? builtin("node:tls")!.connect({ ...to, ALPNProtocols: ["http/1.1"], ...(!isIP(name) && { servername: name }) }) : builtin("node:net")!.connect(to)));
    open.set(at, socket);
    const gone = () => void (open.get(at) === socket && open.delete(at));
    socket.on("error", gone).on("close", gone).unref().resume();
  });
  keep();
  return keep;
}

/** Two lists of JSON, as one. */
const together = (one: string, other: string) => `${one.slice(0, -1)},${other.slice(1)}`;
/** One request on each socket: a second one, behind an answer that is not there yet, is never read once the process is gone. */
function sayThem(): void {
  const { all, open } = place();
  const bodies = new Map<string, { left: Left; body: string }>();
  let most = MOST;
  // The events before the lines, which are said again in the log of the app.
  for (const left of all) {
    const at = placeOf(left);
    const socket = open.get(at);
    if (!socket?.writable || socket.connecting) continue;
    const body = quietly(() => left.take(most));
    if (!body) continue;
    most -= weigh(body);
    const before = bodies.get(at);
    bodies.set(at, { left, body: before ? together(before.body, body) : body });
  }
  for (const [at, { left: { url, key, path }, body }] of bodies) {
    const { host, pathname } = new URL(url);
    open.get(at)!.write(`POST ${pathname.replace(/\/$/, "")}${path} HTTP/1.1\r\nhost: ${host}\r\ncontent-type: application/json\r\n${key ? `authorization: Bearer ${key}\r\n` : ""}content-length: ${weigh(body)}\r\n\r\n${body}`);
  }
}
