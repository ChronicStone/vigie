/**
 * When a request is over: its answer has left, or its caller has. The logger of an app often says all it knows of a request at
 * that same moment, and may listen after us, so the event of the request leaves once everybody has heard, with what they said.
 */
import { quietly } from "./quietly.ts";
import { forTests } from "./recorder.ts";

type Socket = { pending?: boolean } | null;
type Asked = { socket?: Socket; method?: string; headers?: { accept?: string } };
export type Answer = { once(event: "finish" | "close", then: () => void): unknown; req?: Asked; socket?: Socket; headersSent: boolean; writableFinished: boolean; destroyed: boolean };
/** `isOpen`: it still goes on. */
export type Over = "answered" | "left" | "isOpen";
type Waiting = { over(how: Over): void; response: Answer; since?: number; /** Where it is among them. Below zero: it is over. */ at: number };

/** An answer that is a stream may go on for hours. After about half a minute what is known leaves, and nothing is kept for it. */
const LONGEST = 20_000;
const EVERY = 10_000;
/** A list, and no `Set`, as `in-hand.ts` says: one of those would keep each request in memory long after its answer. */
const waiting: Waiting[] = [];
function takeOut(one: Waiting): boolean {
  if (one.at < 0) return false;
  const last = waiting.pop()!;
  if (last !== one) {
    waiting[one.at] = last;
    last.at = one.at;
  }
  one.at = -1;
  return true;
}
/** Those that are over, and leave at the end of this turn. */
const leaving: (() => void)[] = [];
let timer: ReturnType<typeof setInterval> | undefined;

function look() {
  const now = Date.now();
  if (!waiting.length) timer = void clearInterval(timer);
  for (const one of waiting.slice()) {
    // Before its first byte it is work of the app, however long that takes.
    if (one.response.headersSent) one.since ??= now;
    if (one.since !== undefined && now - one.since >= LONGEST) one.over("isOpen");
  }
}
function leaveNow() {
  // One that leaves may make another end, or ask for this too: each is taken out before it is done.
  for (let leave = leaving.shift(); leave; leave = leaving.shift()) quietly(leave);
}
forTests().leaveNow ??= leaveNow;
/** Those that are answered, or that are being, before the process ends. */
export function answeredNow() {
  for (const one of waiting.slice()) if (one.response.headersSent) one.over("isOpen");
  leaveNow();
}

type Emits = { emit(name: string | symbol, ...said: unknown[]): boolean };
/** Around what Node tells of the end of an answer. No listener more: a framework and what sends a file come near the ten that Node takes for a leak. False: it is no answer of Node, as in a test. */
function aroundEnd(response: object, around: (tell: () => boolean, name: "finish" | "close") => boolean): boolean {
  const { emit } = response as Emits;
  if (typeof emit !== "function") return false;
  const telling: Emits["emit"] = function (this: Emits, name, ...said) {
    if (name !== "finish" && name !== "close") return emit.call(this, name, ...said);
    return around(() => emit.call(this, name, ...said), name);
  };
  // Named first. V8 takes a function that is written right where it is assigned for the method of a class, and puts it at once
  // with what lives for ever: it held its request, and all that this one leads to, until the next full collection.
  (response as Emits).emit = telling;
  return true;
}
/** Node tells the end of an answer outside of the work that made it. Here who listens is in that work still, whenever they began to. */
export const endsWithin = (response: object, within: (tell: () => boolean) => boolean) => aroundEnd(response, within);

/** What a page listens to for as long as it is open. An answer that is written piece by piece to a question is asked with POST: how long that one takes is waited for. */
const isLive = ({ method, headers }: Asked = {}) => method === "GET" && /\btext\/event-stream\b/i.test(headers?.accept ?? "");
type Writes = { writeHead?(...said: unknown[]): unknown };
/** When a live connection began to answer, which is all that its page waited for: leaving it later is how it ends. Any other request lasts until it is over. Asked for before the work of the app, which may stay in it for as long as it is open. */
export function openedAt(response: Answer): () => number | undefined {
  if (!isLive(response.req)) return () => undefined;
  let at = response.headersSent ? performance.now() : undefined;
  const { writeHead } = response as Writes;
  if (at === undefined && typeof writeHead === "function") {
    const writing = function (this: unknown, ...said: unknown[]) {
      const written = writeHead.apply(this, said);
      at ??= performance.now();
      return written;
    };
    (response as Writes).writeHead = writing;
  }
  return () => at;
}

/** `ends` is told how at that very moment, to read the status, with when it ended by `performance.now()`. What it gives is done when all have heard. */
export function whenAnswered(response: Answer, ends: (how: Over, at: number) => () => void, opened = openedAt(response)): void {
  const one: Waiting = {
    response,
    at: waiting.length,
    over(how) {
      if (!takeOut(one)) return;
      if (!leaving.length) setImmediate(leaveNow);
      const at = opened();
      quietly(() => leaving.push(ends(at !== undefined && how === "left" ? "answered" : how, at ?? performance.now())));
    },
  };
  waiting.push(one);
  if (response.writableFinished) return one.over("answered");
  if (response.destroyed) return one.over("left");
  // A test may give one that leads nowhere, whose own socket Bun makes up. The second answer on one connection has none yet, and its request has.
  const socket = response.req?.socket ?? response.socket;
  if (!socket || socket.pending) return one.over("answered");
  const over = (name: "finish" | "close") => one.over(name === "finish" || response.writableFinished ? "answered" : "left");
  if (!aroundEnd(response, (tell, name) => (over(name), tell()))) for (const name of ["finish", "close"] as const) response.once(name, () => over(name));
  timer ??= setInterval(look, EVERY);
  timer.unref?.();
}
