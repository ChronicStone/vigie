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
import { sentAlready } from "./lines.ts";
import { notes } from "./notes.ts";
import { place } from "./options.ts";
import { hideValues } from "./queries.ts";
import { quietly } from "./quietly.ts";
import { followLines, sendLines } from "./refused-lines.ts";
import { type Around, type Held, isRefusal, JOB, kindOf, MOST, newRequest, type Request, within, wordsOf } from "./requests.ts";

type Texts = Record<string, unknown>;
type Recorded = { kind?: number; attributes: Texts; events: { attributes?: Texts }[]; status: { code?: number; message?: string }; recordException?(error: unknown, time?: unknown): void };

const SPAN = Symbol.for("OpenTelemetry Context Key SPAN");
const [SERVER, CONSUMER, FAILED] = [1, 4, 2];
/** Where the libraries write what an error says, on a step or on what happened in it. */
const SAID = ["exception.message", "exception.stacktrace", "error.message", "error.stack", "http.error_message"];

/** What the refusals recorded on a step said, for its status, which says it again. */
const refusals = notes<object, string[]>("refusals");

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
  const hearOwn = () => followLines(statusOf, undefined, sentAlready);
  place().statusOf = statusOf;
  if (logs) place().hearOwn = hearOwn;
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
          if (logs) hearOwn();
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
