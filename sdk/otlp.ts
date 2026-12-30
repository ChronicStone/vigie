/**
 * The spans of OpenTelemetry as the text that OTLP says in JSON. It is written as it goes and not from an object of it: an app
 * that answers a thousand requests a second writes a thousand of them, with a dozen attributes each.
 */
import { readOnce } from "./again.ts";
import { stacksInOwnFiles } from "./files.ts";
import { unsent } from "./quietly.ts";
import { viewOf } from "./view.ts";

type Time = readonly [seconds: number, nanos: number];
type Attributes = Record<string, unknown>;
type Around = { traceId: string; spanId: string; traceFlags?: number; traceState?: { serialize(): string } };
type Scope = { name: string; version?: string };
/** What every version of OpenTelemetry gives of a span that has ended. */
export type Ended = {
  name: string; kind: number; spanContext(): Around; startTime: Time; endTime: Time; status: { code: number; message?: string };
  attributes: Attributes; events: readonly { name: string; time: Time; attributes?: Attributes }[]; links: readonly { context: Around; attributes?: Attributes }[];
  resource: { attributes: Attributes }; parentSpanContext?: Around; parentSpanId?: string; instrumentationScope?: Scope; instrumentationLibrary?: Scope;
  droppedAttributesCount?: number;
};

const quote = (text: unknown) => JSON.stringify(String(text));
function nanos([seconds, more]: Time) {
  if (!(Number.isInteger(seconds) && seconds >= 0)) throw new RangeError("A span has a time that is none, or before 1970");
  const rest = Math.round(more);
  // Rounded up to the next second, or given with more than one.
  return rest < 1e9 ? `"${seconds}${String(1e9 + rest).slice(1)}"` : `"${BigInt(seconds) * 1_000_000_000n + BigInt(rest)}"`;
}
/** The names of attributes, as they stand before their value: a few hundred, the same at each request. */
const named = readOnce((key) => `{"key":${JSON.stringify(key)},"value":`);
/** What JSON writes as it is. */
const PLAIN = /^[\w .,:;/$*()=<>@+-]*$/;
function valueOf(value: unknown): string {
  if (typeof value === "string") return value.length < 100 && PLAIN.test(value) ? `{"stringValue":"${value}"}` : `{"stringValue":${JSON.stringify(value)}}`;
  if (typeof value === "boolean") return `{"boolValue":${value}}`;
  // JSON has no word for what is no number.
  if (typeof value === "number" && Number.isFinite(value)) return Number.isSafeInteger(value) ? `{"intValue":"${value}"}` : `{"doubleValue":${value}}`;
  if (Array.isArray(value)) return `{"arrayValue":{"values":[${value.map(valueOf).join()}]}}`;
  return `{"stringValue":${quote(value)}}`;
}
function listOf(attributes: Attributes = {}): string {
  let all = "";
  for (const key of Object.keys(attributes)) {
    const value = attributes[key];
    if (value !== undefined && value !== null) all += `${all && ","}${named(key)}${valueOf(value)}}`;
  }
  return `[${all}]`;
}

function spanOf(span: Ended): string {
  const { traceId, spanId, traceState } = span.spanContext();
  const { name, kind, startTime, endTime, attributes, events, links, status, droppedAttributesCount } = span;
  const above = span.parentSpanContext?.spanId ?? span.parentSpanId;
  const happened = events.map((one) => `{"name":${quote(one.name)},"timeUnixNano":${nanos(one.time)},"attributes":${listOf(one.attributes && stacksInOwnFiles({ ...one.attributes }))}}`);
  const linked = links.map(({ context, attributes: own }) => `{"traceId":"${context.traceId}","spanId":"${context.spanId}","attributes":${listOf(own)}}`);
  // OTLP counts the kinds from one, where zero is not said.
  // Joined and not added: what is added keeps each of its pieces for as long as it waits.
  return [
    `{"traceId":"${traceId}","spanId":"${spanId}",${above ? `"parentSpanId":"${above}",` : ""}${traceState ? `"traceState":${quote(traceState.serialize())},` : ""}"name":${quote(name)},"kind":${kind + 1},"startTimeUnixNano":${nanos(startTime)},"endTimeUnixNano":${nanos(endTime)},"attributes":`,
    listOf(attributes),
    `${droppedAttributesCount ? `,"droppedAttributesCount":${droppedAttributesCount}` : ""},"events":[${happened.join()}],"links":[${linked.join()}],"status":{"code":${status.code}${status.message ? `,"message":${quote(status.message)}` : ""}}}`,
  ].join("");
}

/** One span as it leaves, with what all those of its app and of its library say once. */
export type Text = { resource: string; scope: string; text: string };
type Said = { of: unknown; text: string };
const NOTHING: Said = { of: undefined, text: "" };
/**
 * Writes spans one by one: what waits as a text costs the app little, where a span is some fifty objects that Node.js would
 * carry from one collection to the next. What cannot be written is said, and is undefined.
 */
export function writer(): (span: Ended) => Text | undefined {
  let [ofApp, ofScope] = [NOTHING, NOTHING];
  return (one) => {
    try {
      const span = viewOf(one);
      const text = spanOf(span);
      const { resource, instrumentationScope: scope = span.instrumentationLibrary } = span;
      const { attributes } = resource;
      // The same object for all the spans of an app, once all that it is is known.
      if (ofApp.of !== attributes) ofApp = { of: attributes, text: `{"attributes":${listOf(attributes)}}` };
      if (ofScope.of !== scope || !scope) ofScope = { of: scope, text: JSON.stringify({ name: scope?.name, version: scope?.version }) };
      return { resource: ofApp.text, scope: ofScope.text, text };
    } catch (error) {
      unsent(error);
      return undefined;
    }
  };
}
/** Them all as one request. Undefined: there is none. */
export function together(spans: readonly Text[]): string | undefined {
  if (!spans.length) return undefined;
  const all = new Map<string, Map<string, string[]>>();
  for (const { resource, scope, text } of spans) {
    let of = all.get(resource);
    if (!of) all.set(resource, (of = new Map()));
    const within = of.get(scope);
    if (within) within.push(text);
    else of.set(scope, [text]);
  }
  const resources = [...all].map(([resource, scopes]) => `{"resource":${resource},"scopeSpans":[${[...scopes].map(([scope, own]) => `{"scope":${scope},"spans":[${own.join()}]}`).join()}]}`);
  return `{"resourceSpans":[${resources.join()}]}`;
}
/** Each by itself, so that one that cannot be written takes no other along. Undefined: nothing is left of them. */
export const written = (spans: readonly Ended[]): string | undefined => together(spans.map(writer()).filter((one) => one !== undefined));
