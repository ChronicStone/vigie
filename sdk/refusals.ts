/**
 * What the errors in a trace may say. An answer from 400 to 499 is between the app and its caller: its words may name
 * somebody else, or repeat what was sent. So the trace keeps the kind of the error and the status, and neither the message
 * nor the stack, on the request and on every step inside it. A failure of the app, and a job, which answers nobody, keep both.
 *
 * Two things say that an error is a refusal:
 * - the error itself, as it is recorded inside a request, when it has a status of its own. An app may also fail because of
 *   one, such as the 404 of a provider: when the answer is 500 or more, the last error of the request says why;
 * - the answer to the request, for one that has none, such as the error of a database that the app made a 409 of. That is
 *   known once the request ends, so what a step says waits for it. A step that left before then left without its words.
 *
 * What the app logs of the same errors is held to the same, in `refused-lines.ts`.
 *
 * It needs no package of OpenTelemetry, so it fits the version that is there.
 */
import { hideValues } from "./queries.ts";
import { quietly } from "./quietly.ts";
import { followLines, sendLines } from "./refused-lines.ts";

type Texts = Record<string, unknown>;
type Recorded = { kind?: number; attributes: Texts; events: { attributes?: Texts }[]; status: { code?: number; message?: string }; recordException?(error: unknown, time?: unknown): void };
export type Around = { getValue(key: symbol): unknown };
type Held = { on: Texts; key: string; text: string; isRefusal?: boolean };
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

const SPAN = Symbol.for("OpenTelemetry Context Key SPAN");
const HTTP = Symbol.for("OpenTelemetry SDK Context Key RPC_METADATA");
const [SERVER, CONSUMER, FAILED] = [1, 4, 2];
/** Where the libraries write what an error says, on a step or on what happened in it. */
const SAID = ["exception.message", "exception.stacktrace", "error.message", "error.stack", "http.error_message"];
/** For one request: a stream that never ends must not keep all that went wrong in it. */
export const MOST = 200;

/** Work that nobody waits for an answer of. */
const JOB = Symbol("job");
/** The request or the job that a step is in. Said once for all that follow spans here. */
const within = new WeakMap<object, Request | typeof JOB>();
/** What the refusals recorded on a step said, for its status, which says it again. */
const refusals = new WeakMap<object, string[]>();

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

function take(on: Texts, held: Held[]) {
  for (const key of SAID) {
    const text = on[key];
    if (typeof text !== "string") continue;
    held.push({ on, key, text });
    delete on[key];
  }
}

export type FollowErrors = { /** The status that this framework answers with, when it is given this error and nothing else. */ statusOf: (error: unknown) => unknown; /** Hides in a text what the events of the app hide. */ mask?: (text: string) => string; /** What the app logs with OpenTelemetry goes to Vigie too. */ logs?: boolean };

/** A processor of spans, to be put before the one that sends them. A step without an error costs a look at its kind and its status. */
export function followErrors({ statusOf, mask = (text) => text, logs = false }: FollowErrors) {
  const patched = new WeakSet<object>();
  let last: unknown;

  /** The error itself is only there while it is recorded: after, a span has its texts and not its status. All spans have one class, so this is done once. */
  function patch(span: Recorded) {
    const { recordException } = span;
    if (recordException === last || !recordException) return;
    const type = Object.getPrototypeOf(span) as Recorded;
    if (!patched.has(type) && Object.hasOwn(type, "recordException")) {
      patched.add(type);
      type.recordException = function (this: Recorded, error, time) {
        recordException.call(this, error, time);
        quietly(() => {
          const request = within.get(this);
          if (typeof error !== "object" || error === null || !request || request === JOB) return;
          if (!request.isOver) request.last = wordsOf(error);
          if (!isRefusal(statusOf(error))) return;
          const { message } = error as { message?: unknown };
          const recorded = this.events.at(-1)?.attributes ?? {};
          const words = [message, ...SAID.map((key) => recorded[key])].filter((text): text is string => typeof text === "string" && text !== "");
          if (typeof message === "string" && message && request.refusals.size < MOST) request.refusals.set(message, kindOf(error));
          refusals.set(this, [...(refusals.get(this) ?? []), ...words]);
        });
      };
    }
    last = span.recordException;
  }

  const tell = (held: readonly Held[], request?: Request) => {
    for (const { on, key, text, isRefusal } of held) {
      if (isRefusal && !(request?.isBroken && request.last.some((words) => text.includes(words)))) continue;
      const hidden = { text: mask(text) };
      hideValues(hidden);
      on[key] = hidden.text;
    }
  };

  function ended(span: Recorded) {
    const around = within.get(span);
    const request = around === JOB ? undefined : around;
    if (request && span.kind === SERVER) {
      request.isOver = true;
      const answered = span.attributes["http.response.status_code"] ?? span.attributes["http.status_code"];
      request.isRefused = isRefusal(answered);
      request.isBroken = Number(answered) >= 500;
      if (!request.isRefused) tell(request.held, request);
      request.held = [];
      sendLines(request);
    }
    if (span.status.code !== FAILED && !span.events.length) return;
    const held: Held[] = [];
    for (const { attributes } of span.events) if (attributes) take(attributes, held);
    take(span.attributes, held);
    const { status } = span;
    if (status.message) held.push({ on: status, key: "message", text: status.message });
    if (!held.length) return;
    delete status.message;
    const refused = refusals.get(span);
    if (refused) for (const one of held) one.isRefusal = refused.some((words) => one.text.includes(words));
    if (!request || (request.isOver && !request.isRefused)) return tell(held, request);
    if (!request.isOver) request.held.push(...held.slice(0, MOST - request.held.length));
  }

  return {
    onStart(span: object, parent?: object) {
      quietly(() => {
        const told = span as Recorded;
        patch(told);
        if (told.kind === SERVER) {
          if (logs) followLines(statusOf);
          return void within.set(span, newRequest());
        }
        if (told.kind === CONSUMER) return void within.set(span, JOB);
        const above = (parent as Around | undefined)?.getValue(SPAN) as object | undefined;
        const around = above && within.get(above);
        if (around) within.set(span, around);
      });
    },
    onEnd: (span: object) => void quietly(() => ended(span as Recorded)),
    /** The app leaves: what waits for an answer leaves before it. */
    forceFlush: async () => sendLines(),
    shutdown: async () => sendLines(),
  };
}

const BATCH = { maxQueueSize: "OTEL_BSP_MAX_QUEUE_SIZE", scheduledDelayMillis: "OTEL_BSP_SCHEDULE_DELAY", exportTimeoutMillis: "OTEL_BSP_EXPORT_TIMEOUT", maxExportBatchSize: "OTEL_BSP_MAX_EXPORT_BATCH_SIZE" };
/** How OpenTelemetry sends in batches, from the variables that it reads itself, but only where no processor is given to it. */
export const batchOptions = (env: Readonly<Record<string, string | undefined>> = process.env) =>
  Object.fromEntries(Object.entries(BATCH).flatMap(([option, name]) => (env[name]?.trim() && Number(env[name]) >= 0 ? [[option, Number(env[name])]] : [])));
