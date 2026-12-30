/** A call to a provider, from its beginning to its end: one step of the trace, and the tally on the event of the work that made it. */
import { IN_CALL, judgeStep, nameLast, noteCall, tally } from "./calls.ts";
import { activeContext, beginSpan, ERROR, holding, idsOf, inContext, KINDS, type Span, spanIn } from "./otel.ts";
import { isFollowed, isOurs } from "./place.ts";
import { quietly } from "./quietly.ts";
import { type CallSeen, isHeard, openLog, randomId, record, tellSeen } from "./recorder.ts";
import { kindOf } from "./requests.ts";
import { ambient } from "./runtime.ts";

type Facts = { provider: string; operation: string; host?: string; /** The answers from 400 on that are no failure here. */ expected?: readonly number[] };
/** `ok` and `refused` are said by the app, which has read the answer. With none of these, it was answered and nobody knows how. */
export type CallEnd = { status?: number; error?: unknown; ok?: true; refused?: string };
export type OpenCall = { within<T>(work: () => T): T; end(how: CallEnd): void };

const LONGEST = 60;
/** Why, in one word. What a provider answers often repeats what it was sent, so its sentence stays here. */
const wordOf = (error: unknown) => (typeof error === "object" && error !== null ? kindOf(error) : typeof error === "string" && /^[\w.:-]+$/.test(error) ? error : "Error").slice(0, LONGEST);
function outcomeOf({ status, error, ok, refused }: CallEnd, isExpected = false): Pick<CallSeen, "outcome" | "reason"> {
  if (refused !== undefined) return { outcome: "failed", reason: refused.slice(0, LONGEST) };
  if (isExpected) return { outcome: "ok" };
  if (error !== undefined) return { outcome: "failed", reason: wordOf(error) };
  if (status !== undefined) return status >= 400 ? { outcome: "failed", reason: String(status) } : { outcome: "ok" };
  return { outcome: ok ? "ok" : "answered" };
}

/** The status of an answer, as the clients that throw it keep it: axios, ky, the AWS SDK. */
function statusOf(error: unknown): number | undefined {
  const { status, statusCode, response, $metadata: aws } = (error ?? {}) as { status?: unknown; statusCode?: unknown; response?: { status?: unknown; statusCode?: unknown }; $metadata?: { httpStatusCode?: unknown } };
  return [status, statusCode, response?.status, response?.statusCode, aws?.httpStatusCode].find((one): one is number => typeof one === "number");
}

/**
 * Without a host it is a step from now on, and what is asked inside of it is in it. With one, whoever follows `fetch` and
 * `http` may see the same call: it is looked for at the end, and there is no second step when it is there.
 */
export function beginCall(by: string, { provider, operation, host, expected = [] }: Facts): OpenCall {
  const event = openLog();
  const began = performance.now();
  const from = Date.now();
  const names = { "peer.service": provider, "provider.operation": operation, "server.address": host ?? provider };
  const outer = activeContext();
  const step = host ? undefined : beginSpan(by, `${provider} ${operation}`, { kind: KINDS.CLIENT, attributes: names });
  const seen: never[] = [];
  const inside = step ? holding(step) : host ? outer?.setValue(IN_CALL, seen) : undefined;
  let isOver = false;
  return {
    within: (work) => inContext(inside, work),
    end(how) {
      if (isOver) return;
      isOver = true;
      quietly(() => {
        const durationMs = Math.round(performance.now() - began);
        const known = host && nameLast(seen, { provider, operation, host });
        // What the client that was followed heard, unless somebody has said how it ended.
        const status = how.status ?? (known ? known.status : undefined) ?? (expected.length ? statusOf(how.error) : undefined);
        const isExpected = status !== undefined && status >= 400 && (expected.includes(status) || Boolean(known && known.isTaken));
        const { outcome, reason } = outcomeOf({ ...how, status }, isExpected);
        if (event) tally(event, { provider, operation, status, durationMs });
        if (isHeard()) tellSeen({ call: { adapter: by, provider, operation, ...(host && { host }), ...(status !== undefined && { status }), outcome, ...(reason && { reason }), durationMs } });
        // The one that was seen by itself knows its status, and no more.
        if (known) return void ((isExpected || how.ok || how.refused !== undefined) && judgeStep(known.step, outcome === "failed" ? "failed" : "ok", reason));
        const facts = { ...(status !== undefined && { "http.response.status_code": status }), ...((status === undefined || how.refused !== undefined || how.ok || isExpected) && { "provider.answer": outcome }), ...(reason && { "error.type": reason }) };
        const made: Span | undefined = step ?? (isOurs() ? beginSpan(by, `${provider} ${operation}`, { kind: KINDS.CLIENT, startTime: from, attributes: names }, outer) : undefined);
        if (made) {
          for (const [name, value] of Object.entries(facts)) made.setAttribute(name, value);
          if (outcome === "failed") made.setStatus({ code: ERROR });
          return made.end();
        }
        // In a trace of somebody else there is nothing of ours. With no trace at all, it says its own.
        if (isFollowed()) return;
        const { trace, span } = ambient();
        record({ span: `${provider} ${operation}`, kind: "client", ...names, ...facts, durationMs, failed: outcome === "failed", traceId: trace ?? idsOf(spanIn()).traceId ?? randomId(32), spanId: randomId(16), parent_id: span }, from);
      });
    },
  };
}

/** One that has ended already, which the app timed. */
export function endedCall(by: string, { provider, operation, host, status, durationMs, expected }: Facts & { status: number; durationMs: number }): void {
  const event = openLog();
  const from = Date.now() - durationMs;
  const isExpected = status >= 400 && Boolean(expected?.includes(status));
  const { outcome, reason } = outcomeOf({ status }, isExpected);
  if (isHeard()) tellSeen({ call: { adapter: by, provider, operation, ...(host && { host }), status, outcome, ...(reason && { reason }), durationMs } });
  const make = isOurs() ? (name: string, options: object) => beginSpan(by, name, options as never)! : undefined;
  noteCall({ provider, operation, status, durationMs, host, isExpected }, { event, make });
  if (make || isFollowed()) return;
  const { trace, span } = ambient();
  record({ span: `${provider} ${operation}`, kind: "client", "peer.service": provider, "provider.operation": operation, "server.address": host ?? provider, "http.response.status_code": status, ...(isExpected && { "provider.answer": "ok" }), durationMs, failed: outcome === "failed", traceId: trace ?? randomId(32), spanId: randomId(16), parent_id: span }, from);
}
