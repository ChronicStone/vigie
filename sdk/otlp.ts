/**
 * The spans of OpenTelemetry as the text that OTLP says in JSON. It is written as it goes and not from an object of it: an app
 * that answers a thousand requests a second writes a thousand of them, with a dozen attributes each.
 */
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
  return rest < 1e9 ? `"${seconds}${String(rest).padStart(9, "0")}"` : `"${BigInt(seconds) * 1_000_000_000n + BigInt(rest)}"`;
}
function valueOf(value: unknown): string {
  if (typeof value === "string") return `{"stringValue":${JSON.stringify(value)}}`;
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
    if (value !== undefined && value !== null) all += `${all && ","}{"key":${JSON.stringify(key)},"value":${valueOf(value)}}`;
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
  return `{"traceId":"${traceId}","spanId":"${spanId}",${above ? `"parentSpanId":"${above}",` : ""}${traceState ? `"traceState":${quote(traceState.serialize())},` : ""}"name":${quote(name)},"kind":${kind + 1},"startTimeUnixNano":${nanos(startTime)},"endTimeUnixNano":${nanos(endTime)},"attributes":${listOf(attributes)}${droppedAttributesCount ? `,"droppedAttributesCount":${droppedAttributesCount}` : ""},"events":[${happened.join()}],"links":[${linked.join()}],"status":{"code":${status.code}${status.message ? `,"message":${quote(status.message)}` : ""}}}`;
}

/** Each by itself, so that one that cannot be written takes no other along. Undefined: nothing is left of them. */
export function written(spans: readonly Ended[]): string | undefined {
  const all = new Map<unknown, { resource: string; scopes: Map<unknown, { scope: string; spans: string }> }>();
  for (const one of spans) {
    try {
      const span = viewOf(one);
      const text = spanOf(span);
      const { resource, instrumentationScope: scope = span.instrumentationLibrary } = span;
      let of = all.get(resource);
      if (!of) all.set(resource, (of = { resource: `{"attributes":${listOf(resource.attributes)}}`, scopes: new Map() }));
      const within = of.scopes.get(scope);
      if (within) within.spans += `,${text}`;
      else of.scopes.set(scope, { scope: JSON.stringify({ name: scope?.name, version: scope?.version }), spans: text });
    } catch (error) {
      unsent(error);
    }
  }
  if (!all.size) return undefined;
  const resources = [...all.values()].map(({ resource, scopes }) => `{"resource":${resource},"scopeSpans":[${[...scopes.values()].map(({ scope, spans: own }) => `{"scope":${scope},"spans":[${own}]}`).join()}]}`);
  return `{"resourceSpans":[${resources.join()}]}`;
}
