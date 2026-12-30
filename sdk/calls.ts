import { viewOf } from "./view.ts";

/**
 * A call to a provider that has ended, said by the app: its step in the trace, and the tally on the event of the request
 * or the job that made it. What follows `fetch` and `http` by itself may have seen the same call. Then its step is named,
 * and no second one is made.
 */
export type EndedCall = {
  provider: string;
  operation: string;
  /** None: nobody answered. */
  status?: number;
  durationMs: number;
  /** Whom it was asked of, `api.paynest.example`. */
  host?: string;
  /** The app waits for this answer, whatever its status: it is no failure. */
  isExpected?: boolean;
};
type Attributes = Record<string, unknown>;
type Time = readonly [seconds: number, nanos: number];
/** What this needs of a span, whichever version of OpenTelemetry the app has. */
export type Step = {
  name: string;
  status?: { code: number; message?: string };
  attributes: Attributes;
  startTime: Time;
  endTime?: Time;
  ended?: boolean;
  duration?: Time;
  setAttributes(of: Attributes): unknown;
  setStatus?(status: { code: number }): unknown;
  updateName(name: string): unknown;
};
type Made = { setStatus(status: { code: number }): unknown; end(at: number): void };
export type MakeStep = (name: string, options: { kind: number; startTime: number; attributes: Attributes }) => Made;
/** The event of the work that goes on. */
export type Event = { getContext(): Record<string, unknown>; set(more: Record<string, unknown>): unknown };

const [CLIENT, ERROR] = [2, 2];
/** Clocks and timers are not that exact. */
const SLACK_MS = 25;
const MOST_KEPT = 200;
const ms = ([seconds, nanos]: Time) => seconds * 1_000 + nanos / 1e6;
const said = (attributes: Attributes, ...names: string[]) => names.map((name) => attributes[name]).find((value) => value !== undefined);

/** On the process: what hears of the spans is made in one file of the app, and what is recorded in another. */
const KEPT = Symbol.for("vigie.calls-seen");
const held = globalThis as { [KEPT]?: WeakMap<object, Step[]> };
const seen = () => (held[KEPT] ??= new WeakMap<object, Step[]>());

/** What a call that goes on holds of the steps in it, in the context of OpenTelemetry. */
export const IN_CALL = Symbol.for("vigie.in-call");
const taken = new WeakSet<Step>();
/** Told of each span as it begins, with the work that it is of and where it begins: a call that was seen by itself is found again. */
export function noteStep(span: object, work: object | undefined, within?: { getValue(key: symbol): unknown }): void {
  const step = span as Step & { kind?: number };
  if (step.kind !== CLIENT || said(step.attributes, "http.request.method", "http.method") === undefined) return;
  (within?.getValue(IN_CALL) as Step[] | undefined)?.push(step);
  if (!work) return;
  const all = seen().get(work) ?? [];
  all.push(step);
  if (all.length > MOST_KEPT) all.shift();
  seen().set(work, all);
}

/** The step that is this call: to the same host, within its time, and the nearest to when it began. Each is taken once. */
function takeStep(work: object, { host, status, durationMs }: EndedCall, now: number): Step | undefined {
  const all = seen().get(work) ?? [];
  const began = now - durationMs;
  let best: { at: number; away: number } | undefined;
  for (const [at, step] of all.entries()) {
    const { attributes, startTime, endTime, ended } = step;
    if (taken.has(step)) continue;
    const start = ms(startTime);
    const answered = said(attributes, "http.response.status_code", "http.status_code");
    if (start < began - SLACK_MS || start > now + SLACK_MS || (ended && endTime && ms(endTime) > now + SLACK_MS)) continue;
    if (said(attributes, "server.address", "net.peer.name") !== host) continue;
    if (status !== undefined && answered !== undefined && answered !== status) continue;
    const away = Math.abs(start - began);
    if (!best || away < best.away) best = { at, away };
  }
  return best && all.splice(best.at, 1)[0];
}

const statusOf = ({ attributes }: Step) => {
  const status = said(attributes, "http.response.status_code", "http.status_code");
  return typeof status === "number" ? status : undefined;
};
/** The app says how this call went, which its status alone does not: a 404 may be an answer, and a 200 a refusal. The status stays. */
export function judgeStep(step: Step, outcome: "ok" | "failed", reason?: string): void {
  const one = viewOf(step);
  const { attributes } = one;
  const isBad = outcome === "failed";
  // What follows `fetch` and `http` has written an error of its own by now. One that has ended takes nothing more, and waits to be sent.
  if (!isBad) delete attributes["error.type"];
  const says = { "provider.answer": outcome, ...(isBad && reason && { "error.type": reason }) };
  const status = { code: isBad ? ERROR : 0 };
  if (step.ended) {
    Object.assign(attributes, says);
    one.status = status;
  } else {
    step.setAttributes(says);
    step.setStatus?.(status);
  }
}
/** Whether this answer is one that the app waits for. */
export function expectStep(step: Step, expected: readonly number[] | undefined): void {
  const status = statusOf(step);
  if (status !== undefined && status >= 400 && expected?.includes(status)) judgeStep(step, "ok");
}

/** Of the steps that were made inside of a call, the one that answered it: the last to that host. A token that was renewed first, or a try that failed, stays its own. */
export function nameLast(steps: readonly Step[], { host, ...names }: { host: string; provider: string; operation: string }): { step: Step; status?: number; isTaken: boolean } | undefined {
  const step = steps.findLast((one) => !taken.has(one) && said(one.attributes, "server.address", "net.peer.name") === host);
  if (!step) return undefined;
  taken.add(step);
  nameStep(step, names);
  return { step, status: statusOf(step), isTaken: viewOf(step).attributes["provider.answer"] === "ok" };
}
/** `template`: what was asked for, `/labels/:id`, for an address that does not leave. Without an operation, only whose it is is known. */
export function nameStep(step: Step, { provider, operation, template }: { provider: string; operation?: string; template?: string }) {
  const one = viewOf(step);
  const name = operation ? `${provider} ${operation}` : one.name;
  const names = { "peer.service": provider, ...(operation && { "provider.operation": operation }), ...(template && { "url.template": template }) };
  // One that has ended takes nothing more, and waits to be sent.
  if (step.ended) {
    one.name = name;
    Object.assign(one.attributes, names);
  } else {
    step.updateName(name);
    step.setAttributes(names);
  }
}

/** `my-provider` holds its figures in `myProvider`. */
const fieldOf = (provider: string) => provider.replace(/[^A-Za-z0-9]+([A-Za-z0-9])/g, (_, letter: string) => letter.toUpperCase());
const partOf = (held: unknown, name: string) => (typeof held === "object" && held !== null ? (held as Record<string, unknown>)[name] : undefined);
/** A figure of a tally, and nothing yet when there is none. */
export const countOf = (held: unknown, name: string) => {
  const value = partOf(held, name);
  return typeof value === "number" ? value : 0;
};

export function tally(event: Event, { provider, operation, status, durationMs }: Omit<EndedCall, "host" | "isExpected">) {
  const field = fieldOf(provider);
  const before = partOf(event.getContext()[field], "remote");
  event.set({ [field]: { remote: { requestCount: countOf(before, "requestCount") + 1, durationMs: Math.round(countOf(before, "durationMs") + durationMs), lastOperation: operation, ...(status === undefined ? {} : { lastStatus: status }) } } });
}

const tallied = new WeakSet<object>();
/** One that ended, of a provider that the app named: counted on the event of the work that asked, unless a `vigie.call` has done it. */
export function tallyStep(step: Step, event: Event | undefined): void {
  const { attributes, duration } = viewOf(step);
  const [provider, operation] = [attributes["peer.service"], attributes["provider.operation"] ?? said(attributes, "http.request.method", "http.method")];
  if (!event || typeof provider !== "string" || taken.has(step) || tallied.has(step)) return;
  tallied.add(step);
  const status = said(attributes, "http.response.status_code", "http.status_code");
  tally(event, { provider, operation: String(operation), durationMs: duration ? ms(duration) : 0, ...(typeof status === "number" && { status }) });
}

/** `work`: what the steps of this call were noted under. `make`: none, in a trace that is not ours. */
export function noteCall(call: EndedCall, { event, work = event, make, now = Date.now() }: { event: Event | undefined; work?: object; make?: MakeStep; now?: number }): void {
  const { provider, operation, status, durationMs, host, isExpected } = call;
  // Without a host, nobody can say that they are the same.
  const known = host && work && make && takeStep(work, call, now);
  if (event && !(known && tallied.has(known))) tally(event, call);
  if (!make) return;
  const name = `${provider} ${operation}`;
  const names = { "peer.service": provider, "provider.operation": operation };
  if (known) {
    taken.add(known);
    if (isExpected) judgeStep(known, "ok");
    return nameStep(known, call);
  }
  const step = make(name, { kind: CLIENT, startTime: now - durationMs, attributes: { ...names, "server.address": host ?? provider, ...(status === undefined ? {} : { "http.response.status_code": status }), ...(isExpected && { "provider.answer": "ok" }) } });
  if (!isExpected && (status === undefined || status >= 400)) step.setStatus({ code: ERROR });
  step.end(now);
}
