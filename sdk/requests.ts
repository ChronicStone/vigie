/** The request or the job that something happens in, for what is said of an error: `refusals.ts` in a trace, `refused-lines.ts` in a log. */
import { notes } from "./notes.ts";
type Texts = Record<string, unknown>;
export type Around = { getValue(key: symbol): unknown };
export type Held = { on: Texts; key: string; text: string; isRefusal?: boolean };
export type Request = {
  isOver: boolean;
  /** Answered from 400 to 499, and from 500 on. */
  isRefused: boolean;
  isBroken: boolean;
  held: Held[];
  /** What the last error in it says, and what its causes say. */
  last: string[];
  /** The refusals recorded in it: what each says, and its kind. */
  refusals: Map<string, string>;
  /** What it logged of an error, which waits for its answer. */
  lines: (() => void)[];
};

export const SPAN = Symbol.for("OpenTelemetry Context Key SPAN");
export const HTTP = Symbol.for("OpenTelemetry SDK Context Key RPC_METADATA");
/** For one request: a stream that never ends must not keep all that went wrong in it. */
export const MOST = 200;

/** Work that nobody waits for an answer of. */
export const JOB = Symbol("job");
/** The request or the job that a step is in. Said once for all that follow spans here. */
export const within = notes<object, Request | typeof JOB>("within");

export const isRefusal = (status: unknown) => typeof status === "number" && status >= 400 && status < 500;

export const newRequest = (isOver = false): Request => ({ isOver, isRefused: false, isBroken: false, held: [], last: [], refusals: new Map(), lines: [] });

/** Where this context is. None: outside of a request, or in a job. */
export function requestOf(around?: Around): Request | undefined {
  const span = around?.getValue(SPAN) as object | undefined;
  const found = span && within.get(span);
  if (found) return found === JOB ? undefined : found;
  // Another OpenTelemetry follows the requests: that this is one is all that can be known.
  const { span: http } = (around?.getValue(HTTP) ?? {}) as { span?: object };
  return http && (within.get(http) === JOB ? undefined : (within.get(http) as Request | undefined) ?? newRequest(true));
}

/** What an error says, and what those that it comes from say. */
export function wordsOf(error: unknown) {
  const words: string[] = [];
  for (let one = error as { message?: unknown; cause?: unknown } | undefined, i = 0; one && typeof one === "object" && i < 5; one = one.cause as typeof one, i++) if (typeof one.message === "string" && one.message) words.push(one.message);
  return words;
}

/** The kind of an error, as OpenTelemetry says it. */
export function kindOf(error: object) {
  const { code, name, type } = error as { code?: unknown; name?: unknown; type?: unknown };
  return String(code || type || name || "Error");
}
