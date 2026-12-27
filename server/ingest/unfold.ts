import { BodyRefused } from "./body.ts";
import { type Signal } from "./proto.ts";

/**
 * What a payload weighs once it is rows. Each row has the facts of its app beside its own, so one long fact said once and a
 * thousand empty lines make a thousand times that fact: 300 KB became 1.7 GB, and the server was gone.
 */
const MB = 1024 * 1024;
const MOST = { server: 64 * MB, page: 12 * MB };
/** An empty line, as a row and in memory. */
const ROW = 1_000;
/** What an event of a span adds when it says nothing. */
const EVENT = 100;

const list = (value: unknown): any[] => (Array.isArray(value) ? value : []);
const weigh = (value: unknown) => (value === undefined ? 0 : JSON.stringify(value).length);
const sum = (all: unknown, of: (one: any) => number) => list(all).reduce((total, one) => total + of(one), 0);

const WEIGHT: Record<Signal, (payload: any) => number> = {
  traces: ({ resourceSpans }) => sum(resourceSpans, ({ resource, scopeSpans }) => {
    const each = ROW + weigh(resource);
    return sum(scopeSpans, ({ spans }) => sum(spans, (span) => each + EVENT * list(span?.events).length));
  }),
  logs: ({ resourceLogs }) => sum(resourceLogs, ({ resource, scopeLogs }) => (ROW + weigh(resource)) * sum(scopeLogs, ({ logRecords }) => list(logRecords).length)),
  metrics: ({ resourceMetrics }) => sum(resourceMetrics, ({ scopeMetrics }) => sum(scopeMetrics, ({ metrics }) => sum(metrics, ({ name, unit, description, gauge, sum: total, histogram }) =>
    (ROW + weigh([name, unit, description])) * sum([gauge, total, histogram], (points) => list(points?.dataPoints).length)))),
};

/** Said before any row is made. */
export function mustNotUnfold(signal: Signal, payload: any, bytes: number, fromPage: boolean) {
  const most = MOST[fromPage ? "page" : "server"];
  if (bytes + WEIGHT[signal](payload ?? {}) > most) throw new BodyRefused(413, `As rows, each with the facts of its app, this is over ${most / MB} MB. Send it in smaller parts.`);
}
