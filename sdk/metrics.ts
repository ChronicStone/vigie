/** Levels, counts and spreads: added up here, sent as OpenTelemetry metrics now and then, never one by one. */
import { say, type Told, type Wire } from "./runtime.ts";
import { type Meaning } from "./schema.ts";

/** The same for all, or two processes could not be added up: each is 1.41 times the one before, from 0.001 to 1.1e12. */
const BOUNDS = /* @__PURE__ */ Array.from({ length: 101 }, (_, i) => 2 ** ((i - 20) / 2));
const UNITS: Record<string, string> = { bytes: "By", percent: "%", ms: "ms" };
const AMOUNTS = new Set(["money", "ms", "bytes", "percent", "count", "measure"]);
/** Different sets of words one process may send of one metric. The others are added up together, as OpenTelemetry does, so the total stays true. */
const MOST = 2_000;
/** With the bounds of a spread each weighs two or three KB, and Vigie takes 16 MB in one request. */
const TOGETHER = 2_000;
type Series = { at: Wire; sum: number; count: number; min: number; max: number; buckets: number[] };
export const listed = (values: Wire) => Object.entries(values).filter(([, value]) => value !== undefined).map(([key, value]) => ({ key, value: { stringValue: String(value) } }));

export function openMetrics(resource: Wire) {
  const all = new Map<string, { told: Told; unit: string; series: Map<string, Series> }>();
  let since = Date.now();
  function add(told: Told, name: string, unit: string, n: number, words: Wire) {
    let metric = all.get(name);
    if (!metric) all.set(name, (metric = { told, unit, series: new Map() }));
    let [at, key] = [words, JSON.stringify(words)];
    if (!metric.series.has(key) && metric.series.size >= MOST) {
      say(`${name} has more than ${MOST} different ${Object.keys(words).join(", ")}. ${told.is === "gauge" ? "The others are not sent." : "The others are added up together."}`);
      if (told.is === "gauge") return;
      key = JSON.stringify((at = { "otel.metric.overflow": true }));
    }
    let one = metric.series.get(key);
    if (!one) metric.series.set(key, (one = { at, sum: 0, count: 0, min: n, max: n, buckets: [] }));
    one.sum = told.is === "gauge" ? n : one.sum + n;
    one.count++;
    if (told.is === "histogram") {
      [one.min, one.max] = [Math.min(one.min, n), Math.max(one.max, n)];
      const bucket = BOUNDS.findIndex((bound) => n <= bound);
      (one.buckets.length ? one.buckets : (one.buckets = BOUNDS.map(() => 0).concat(0)))[bucket < 0 ? BOUNDS.length : bucket]!++;
    }
  }
  return {
    measure(told: Told, fields: Wire) {
      const words: Wire = {};
      const amounts: [string, Meaning, number][] = [];
      for (const [name, value] of Object.entries(fields)) {
        const meaning = (told.fields[name] as { "~vigie"?: Meaning } | undefined)?.["~vigie"];
        if (meaning?.kind && AMOUNTS.has(meaning.kind)) amounts.push([name, meaning, value as number]);
        else words[name] = value;
      }
      const amountless = !Object.values(told.fields).some((schema) => AMOUNTS.has((schema as { "~vigie"?: Meaning })["~vigie"]?.kind ?? ""));
      if (amountless && told.is === "counter") add(told, told.id, "", 1, words);
      for (const [name, { kind, unit }, n] of amounts) add(told, `${told.id}.${name}`, kind === "money" ? String(fields[`${name}.currency`]) : (unit ?? UNITS[kind!] ?? ""), n, words);
    },
    /** What was counted since the last time, as OTLP: one for each request, and none when nothing was. */
    take(): object[] {
      const [startTimeUnixNano, timeUnixNano] = [`${since}000000`, `${(since = Date.now())}000000`];
      const parts: object[][] = [];
      let size = Infinity;
      for (const [name, { told, unit, series }] of all) {
        const points = [...series.values()].map(({ at, sum, count, min, max, buckets }) => ({ timeUnixNano, startTimeUnixNano, attributes: listed(at), ...(told.is === "histogram" ? { count, sum, min, max, explicitBounds: BOUNDS, bucketCounts: buckets } : { asDouble: sum }) }));
        const delta = { aggregationTemporality: 1, dataPoints: points };
        // One metric has no more than fit in a request.
        if ((size += points.length) > TOGETHER) size = (parts.push([]), points.length);
        parts.at(-1)!.push({ name, unit, description: told.description, ...(told.is === "gauge" ? { gauge: { dataPoints: points } } : told.is === "counter" ? { sum: { ...delta, isMonotonic: true } } : { histogram: delta }) });
      }
      all.clear();
      return parts.map((metrics) => ({ resourceMetrics: [{ resource: { attributes: listed(resource) }, scopeMetrics: [{ metrics }] }] }));
    },
  };
}
