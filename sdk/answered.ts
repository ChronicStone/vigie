/**
 * When a request is over: its answer has left, or its caller has. The logger of an app often says all it knows of a request at
 * that same moment, and may listen after us, so the event of the request leaves once everybody has heard, with what they said.
 */
import { quietly } from "./quietly.ts";
import { forTests } from "./recorder.ts";

type Socket = { pending?: boolean } | null;
export type Answer = { once(event: "finish" | "close", then: () => void): unknown; req?: { socket?: Socket }; socket?: Socket; headersSent: boolean; writableFinished: boolean; destroyed: boolean };
/** `isOpen`: it still goes on. */
export type Over = "answered" | "left" | "isOpen";
type Waiting = { over(how: Over): void; response: Answer; since?: number };

/** An answer that is a stream may go on for hours. After about half a minute what is known leaves, and nothing is kept for it. */
const LONGEST = 20_000;
const EVERY = 10_000;
const waiting = new Set<Waiting>();
/** Those that are over, and leave at the end of this turn. */
const leaving = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;

function look() {
  const now = Date.now();
  if (!waiting.size) timer = void clearInterval(timer);
  for (const one of waiting) {
    // Before its first byte it is work of the app, however long that takes.
    if (one.response.headersSent) one.since ??= now;
    if (one.since !== undefined && now - one.since >= LONGEST) one.over("isOpen");
  }
}
function leaveNow() {
  for (const leave of leaving) quietly(leave);
  leaving.clear();
}
forTests().leaveNow ??= leaveNow;
/** Those that are answered, or that are being, before the process ends. */
export function answeredNow() {
  for (const one of waiting) if (one.response.headersSent) one.over("isOpen");
  leaveNow();
}

type Emits = { emit(name: string | symbol, ...said: unknown[]): boolean };
/** Around what Node tells of the end of an answer. No listener more: a framework and what sends a file come near the ten that Node takes for a leak. False: it is no answer of Node, as in a test. */
function aroundEnd(response: object, around: (tell: () => boolean, name: "finish" | "close") => boolean): boolean {
  const { emit } = response as Emits;
  if (typeof emit !== "function") return false;
  (response as Emits).emit = function (name, ...said) {
    const tell = () => emit.call(this, name, ...said);
    return name === "finish" || name === "close" ? around(tell, name) : tell();
  };
  return true;
}
/** Node tells the end of an answer outside of the work that made it. Here who listens is in that work still, whenever they began to. */
export const endsWithin = (response: object, within: (tell: () => boolean) => boolean) => aroundEnd(response, within);

/** `ends` is told how at that very moment, to read the time and the status, and what it gives is done when all have heard. */
export function whenAnswered(response: Answer, ends: (how: Over) => () => void): void {
  const one: Waiting = {
    response,
    over(how) {
      if (!waiting.delete(one)) return;
      if (!leaving.size) setImmediate(leaveNow);
      quietly(() => leaving.add(ends(how)));
    },
  };
  waiting.add(one);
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
