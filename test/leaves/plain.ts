/**
 * What left an app, said so that two runs of it are the same: without its ids, its times and its ports, and with all the
 * rest. A step is under the one that it happened in, so what is compared is the whole tree of each request.
 */
import { type Kept } from "./receiver.ts";

type Value = Record<string, unknown>;
type Listed = { key: string; value?: Value }[];
type Span = { traceId: string; spanId: string; parentSpanId?: string; traceState?: string; name: string; kind?: number; startTimeUnixNano: string; endTimeUnixNano: string; attributes?: Listed; events?: { name: string; timeUnixNano: string; attributes?: Listed }[]; links?: { traceId: string; spanId: string; attributes?: Listed }[]; status?: { code?: number; message?: string } };
/** `host.id` is left out: another program is asked for it, and what leaves before it has answered lacks it. */
export type Known = {
  /** What is another one in each run, and what it is called here: a port, a folder. */
  words: readonly (readonly [text: string, called: string])[];
  /** The traces that were asked for, by what they are called here. */
  traces: Readonly<Record<string, string>>;
  /** Where Vigie listens. What calls it is not a call of the app, though OpenTelemetry's exporter counts its own at times. */
  vigie: number;
};

/** A whole number is one, however it was sent. */
function valueOf(value: Value = {}): unknown {
  const [[kind, held] = ["nothing", undefined]] = Object.entries(value);
  if (kind === "intValue") return Number(held);
  if (kind === "doubleValue") return Number.isInteger(held) ? { double: held } : held;
  if (kind === "arrayValue") return ((held as { values?: Value[] }).values ?? []).map(valueOf);
  if (kind === "kvlistValue") return fieldsOf((held as { values?: Listed }).values);
  return held;
}
const fieldsOf = (list: Listed = []): Value => Object.fromEntries(list.map(({ key, value }): [string, unknown] => [key, valueOf(value)]).sort(([a], [b]) => (a < b ? -1 : 1)));

/** By its name, for what no two runs say the same. That it is there still counts. `line`: where Postgres is in its own source, another in each version. */
const OF_THE_RUN = /^(?:process\.pid|process\.command_args|process\.command|process\.executable\.(?:path|name)|process\.owner|process\.runtime\.\w+|host\.\w+|os\.\w+|service\.instance\.id|thread\.id|thread\.name|(?:network\.peer|net\.peer|client|server)\.port|user_agent\.original|time|timestamp|duration|durationMs|waitMs|at|ms|.*requestId|.*\.requestId|task\.id|(?:task|db)\.(?:waitMs|durationMs)|run\.id|vigie\.id|id|version|line|start|end)$/;
const HEX = /\b(?:[\da-f]{32}|[\da-f]{16})\b/g;
const UUID = /[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}/g;

export function plain(kept: Kept, { words, traces, vigie }: Known) {
  const names = new Map(Object.entries(traces).map(([name, id]) => [id, name]));
  const text = (given: string) => {
    let out = given;
    for (const [one, called] of words) out = out.replaceAll(one, called);
    out = out.replace(UUID, "<uuid>").replace(HEX, (id) => (names.has(id) ? `<trace ${names.get(id)}>` : "<id>"));
    return /\n\s+at /.test(out) ? stackOf(out) : out;
  };
  /** Where it was, in the files of the app: what is between them is of the libraries, and of what follows them. */
  const stackOf = (stack: string) => stack.split("\n").filter((line) => !/^\s+at /.test(line) || (/<app>/.test(line) && !/node_modules/.test(line))).map((line) => line.replace(/file:\/\//, "").trim());
  const same = (value: unknown, key = ""): unknown => {
    if (OF_THE_RUN.test(key) && value !== undefined && value !== null) return `<${typeof value}>`;
    if (typeof value === "string") return text(value);
    if (Array.isArray(value)) return value.map((one) => same(one));
    if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([name, held]) => [name, same(held, name)]).sort(([a], [b]) => ((a as string) < (b as string) ? -1 : 1)));
    return value;
  };
  const all = <Of>(list: unknown) => (list ?? []) as Of[];

  const wrong: string[] = [];
  const resources = new Set<string>();
  type Known = Span & { scope: string };
  const spans: Known[] = [];
  for (const { resourceSpans } of kept.traces) for (const { resource, scopeSpans } of all<{ resource: { attributes: Listed }; scopeSpans: { scope?: { name?: string }; spans: Span[] }[] }>(resourceSpans)) {
    resources.add(JSON.stringify(same(fieldsOf(resource?.attributes))));
    for (const { scope, spans: some } of scopeSpans) for (const span of some) spans.push({ ...span, scope: scope?.name ?? "" });
  }
  const byId = new Map(spans.map((span) => [span.spanId, span]));
  if (byId.size !== spans.length) wrong.push("A span has left twice.");
  const under = new Map<string, Known[]>();
  const roots: Known[] = [];
  for (const span of spans) {
    const parent = span.parentSpanId && byId.get(span.parentSpanId);
    if (parent) under.set(parent.spanId, [...(under.get(parent.spanId) ?? []), span]);
    else roots.push(span);
    if (BigInt(span.endTimeUnixNano) < BigInt(span.startTimeUnixNano)) wrong.push(`${span.name} ends before it begins.`);
    if (Math.abs(Number(BigInt(span.startTimeUnixNano) / 1_000_000n) - Date.now()) > 600_000) wrong.push(`${span.name} is of another time.`);
  }
  const sorted = (list: unknown[]) => list.map((one) => JSON.stringify(one)).sort().map((one) => JSON.parse(one) as unknown);
  function treeOf(span: Known): Value {
    const { name, kind, scope, attributes, events = [], links = [], status, traceState } = span;
    const kids = under.get(span.spanId) ?? [];
    return {
      name: text(name), kind, scope,
      ...(traceState && { traceState }),
      attributes: same(fieldsOf(attributes)),
      ...(events.length && { events: events.map(({ name, attributes }) => ({ name, attributes: same(fieldsOf(attributes)) })) }),
      ...(links.length && { links: links.map((link) => ({ to: byId.get(link.spanId)?.name ?? names.get(link.traceId) ?? "<elsewhere>", attributes: same(fieldsOf(link.attributes)) })) }),
      // In protobuf what is 0, empty or false is not there, and in JSON it may be.
      ...((status?.code || status?.message) && { status: same({ code: status.code ?? 0, ...(status.message && { message: status.message }) }) }),
      ...(kids.length && { inside: sorted(kids.map(treeOf)) }),
    };
  }
  const asked: Record<string, unknown[]> = {};
  const others = new Set<string>();
  for (const root of roots) {
    const name = names.get(root.traceId);
    const tree = { ...treeOf(root), ...(root.parentSpanId && { isOfAnother: true }) };
    if (name) (asked[name] ??= []).push(tree);
    else others.add(JSON.stringify(tree));
  }

  const inTrace = (trace?: string, span?: string) => (trace ? `${names.has(trace) ? `<trace ${names.get(trace)}>` : "another trace"}, ${byId.get(span ?? "")?.name ?? "no step"}` : "none");
  type Log = { traceId?: string; spanId?: string; severityNumber?: number; severityText?: string; body?: Value; attributes?: Listed; eventName?: string };
  const logs: unknown[] = [];
  for (const { resourceLogs } of kept.logs) for (const { resource, scopeLogs } of all<{ resource: { attributes: Listed }; scopeLogs: { scope?: { name?: string }; logRecords: Log[] }[] }>(resourceLogs)) {
    resources.add(JSON.stringify(same(fieldsOf(resource?.attributes))));
    for (const { scope, logRecords } of scopeLogs) for (const { traceId, spanId, severityNumber, severityText, body, attributes, eventName } of logRecords) logs.push({ scope: scope?.name, in: inTrace(traceId, spanId), severityNumber, severityText, body: same(valueOf(body)), attributes: same(fieldsOf(attributes)), eventName });
  }

  type Point = { attributes?: Listed; asDouble?: number; asInt?: string; count?: string; sum?: number; min?: number; max?: number; bucketCounts?: string[]; explicitBounds?: number[] };
  type Metric = { name: string; description?: string; unit?: string } & Record<"gauge" | "sum" | "histogram", { dataPoints?: Point[]; aggregationTemporality?: number; isMonotonic?: boolean } | undefined>;
  const metrics: Record<string, unknown> = {};
  for (const { resourceMetrics } of kept.metrics) for (const { resource, scopeMetrics } of all<{ resource: { attributes: Listed }; scopeMetrics: { scope?: { name?: string }; metrics: Metric[] }[] }>(resourceMetrics)) {
    resources.add(JSON.stringify(same(fieldsOf(resource?.attributes))));
    // The last one says all that was counted since the app began.
    for (const { scope, metrics: some } of scopeMetrics) for (const { name, description, unit, ...how } of some) {
      const [kind, data] = Object.entries(how).find(([, held]) => held?.dataPoints) ?? ["none", undefined];
      const isOfApp = scope?.name?.startsWith("shop");
      const ofApp = (data?.dataPoints ?? []).filter(({ attributes }) => fieldsOf(attributes)["server.port"] !== vigie);
      if (!ofApp.length && data?.dataPoints?.length) continue;
      const points = ofApp.map(({ attributes, asDouble, asInt, count, sum, min, max, bucketCounts, explicitBounds }) => ({
        attributes: same(fieldsOf(attributes)),
        ...(explicitBounds && { explicitBounds }),
        // What the app counted is known. How long a request took is not, and how many there were is.
        ...(isOfApp ? { value: asDouble ?? (asInt === undefined ? undefined : Number(asInt)), count: count === undefined ? undefined : Number(count), sum, min, max, bucketCounts: bucketCounts?.map(Number) } : /^http\.server|^db\./.test(name) && kind === "histogram" ? { count: Number(count) } : {}),
      }));
      metrics[`${scope?.name}: ${name}`] = { kind, description: description || undefined, unit: unit || undefined, temporality: data?.aggregationTemporality, isMonotonic: data?.isMonotonic || undefined, points: /resource\.active|gc\.duration/.test(name) ? /* What was open, or cleaned, just then. */ points.length > 0 : sorted(points) };
    }
  }

  const said = kept.said.flatMap(({ path, body }): object[] => {
    if (path !== "/v1/events") return [{ path, body: same(body) }];
    return (body as Value[]).map(({ trace_id, span_id, ...event }) => ({ path, in: inTrace(trace_id as string, span_id as string), event: same(event) }));
  });
  return {
    resources: [...new Set([...resources].map((one) => one.replace(/"host\.id":"<string>",?/, "")))].sort().map((one) => JSON.parse(one) as unknown),
    asked: Object.fromEntries(Object.entries(asked).sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, trees]) => [name, sorted(trees)])),
    others: [...others].sort().map((one) => JSON.parse(one) as unknown),
    logs: sorted(logs),
    metrics: Object.fromEntries(Object.entries(metrics).sort(([a], [b]) => (a < b ? -1 : 1))),
    said: sorted(said),
    wrong,
  };
}
export type Plain = ReturnType<typeof plain>;

/** Each field that is not the same, one for each line. */
export function differences(before: unknown, after: unknown, at = ""): string[] {
  if (Object.is(before, after)) return [];
  const isHeld = (value: unknown): value is object => typeof value === "object" && value !== null;
  if (!isHeld(before) || !isHeld(after) || Array.isArray(before) !== Array.isArray(after)) return [`${at}: ${JSON.stringify(before)?.slice(0, 300)} → ${JSON.stringify(after)?.slice(0, 300)}`];
  if (Array.isArray(before) && Array.isArray(after)) {
    // What is the same in both stands for itself, so that one more is said once.
    const left = after.map((one) => JSON.stringify(one));
    const gone = before.filter((one) => {
      const found = left.indexOf(JSON.stringify(one));
      if (found >= 0) left.splice(found, 1);
      return found < 0;
    });
    const come = left.map((one) => JSON.parse(one) as unknown);
    const nameOf = (one: unknown) => (isHeld(one) && "name" in one ? String(one.name) : "");
    return [
      ...gone.flatMap((one) => {
        const twin = come.findIndex((other) => nameOf(other) === nameOf(one));
        const [other] = twin < 0 ? [] : come.splice(twin, 1);
        return other === undefined ? [`${at}[${nameOf(one)}]: gone ${JSON.stringify(one).slice(0, 300)}`] : differences(one, other, `${at}[${nameOf(one)}]`);
      }),
      ...come.map((one) => `${at}[${nameOf(one)}]: more ${JSON.stringify(one).slice(0, 300)}`),
    ];
  }
  const [a, b] = [before as Record<string, unknown>, after as Record<string, unknown>];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((key) => differences(a[key], b[key], at ? `${at}.${key}` : key));
}
