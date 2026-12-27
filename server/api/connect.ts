import { holdsAcross } from "../access/can.ts";
import { config } from "../config.ts";
import { QUIET, refusedSince } from "../ingest/refusals.ts";
import { query } from "../lib/clickhouse.ts";
import type { Actor } from "./http.ts";

const [HOUR, STEP, STEPS] = [3_600_000, 15_000, 40];
/** What Vigie draws its pages from, and what an app adds to have it. */
const PARTS = ["visits", "requests", "database", "logs", "jobs", "releases", "customers"] as const;
export type Part = (typeof PARTS)[number];

type Arrived = { service: string; environment: string; first: number };
type Counted = Record<Part, number> & { events: number; last: number; first: number };
/** The first of each kind, as it is named where it can be opened. */
export type FirstEvent = { at: number; kind: "page" | "request" | "job" | "database" | "span" | "log"; name: string; took: number; trace: string };

/** Everything a service sent: its events, and the steps of its traces for those that send nothing else. */
const SENT = `SELECT ServiceName AS service, Environment AS environment, Timestamp AS at, LogAttributes['vigie.setup'] = 'true' AS setup FROM logs WHERE Timestamp >= {from:DateTime64(3)}
  UNION ALL SELECT ServiceName, Environment, Timestamp, false FROM spans WHERE Timestamp >= {from:DateTime64(3)}`;
const OF = "ServiceName = {service:String} AND Environment = {environment:String} AND Timestamp >= {from:DateTime64(3)}";
const time = (at: number) => new Date(at).toISOString().replace("T", " ").replace("Z", "");

/**
 * An app nobody knew a moment ago. It may have sent before, and been silent long enough to be new again. What its installer
 * sent before this page opened is not the app. On one's own machine, an app started just before the page is the one too.
 */
async function newOne(since: number, local: boolean): Promise<Arrived | undefined> {
  const [found] = await query<Arrived>(
    `SELECT service, environment, toUnixTimestamp64Milli(min(at)) AS first FROM (${SENT}) WHERE service != '' AND NOT (setup AND at < {since:DateTime64(3)}) GROUP BY service, environment HAVING min(at) >= {began:DateTime64(3)} AND max(at) >= {since:DateTime64(3)} ORDER BY first DESC LIMIT 1`,
    { params: { from: time(since - QUIET), since: time(since), began: time(local ? since - QUIET / 2 : since) } },
  );
  return found;
}

async function whatCame({ service, environment }: Pick<Arrived, "service" | "environment">, now: number) {
  const params = { service, environment, from: time(now - HOUR), step: STEP / 1000 };
  const [[logs], [spans], slots, first] = await Promise.all([
    query<Counted>(`SELECT count() AS events, toUnixTimestamp64Milli(max(Timestamp)) AS last, toUnixTimestamp64Milli(min(Timestamp)) AS first, countIf(Operation = 'page.viewed') AS visits, countIf(Kind = 'request') AS requests, countIf(DbQueries > 0) AS database, countIf(Kind = 'log') AS logs, countIf(Kind = 'task') AS jobs, countIf(ServiceVersion != '') AS releases, countIf(UserId != '') AS customers FROM logs WHERE ${OF}`, { params }),
    query<Counted>(`SELECT count() AS events, toUnixTimestamp64Milli(max(Timestamp)) AS last, toUnixTimestamp64Milli(min(Timestamp)) AS first, 0 AS visits, 0 AS requests, countIf(HasStatement) AS database, 0 AS logs, 0 AS jobs, countIf(ServiceVersion != '') AS releases, countIf(UserId != '') AS customers FROM spans WHERE ${OF}`, { params }),
    query<{ slot: number; n: number }>(`SELECT intDiv(toUnixTimestamp(at), {step:UInt32}) AS slot, count() AS n FROM (${SENT}) WHERE service = {service:String} AND environment = {environment:String} GROUP BY slot`, { params: { ...params, from: time(now - STEP * STEPS) } }),
    query<FirstEvent>(
      `SELECT toUnixTimestamp64Milli(Timestamp) AS at, kind, name, took, trace FROM (
        SELECT Timestamp, multiIf(Operation = 'page.viewed', 'page', Kind = 'request', 'request', Kind = 'task', 'job', 'log') AS kind, multiIf(Operation = 'page.viewed', Route, Kind = 'request', concat(Method, ' ', Route), Kind = 'task', TaskKind, Body) AS name, DurationMs AS took, TraceId AS trace FROM logs WHERE ${OF} ORDER BY Timestamp LIMIT 200
        UNION ALL
        SELECT Timestamp, if(HasStatement, 'database', 'span') AS kind, if(HasStatement, substring(DbStatement, 1, 200), SpanName) AS name, Duration / 1e6 AS took, TraceId AS trace FROM spans WHERE ${OF} AND (HasStatement OR (ParentSpanId = '' AND TraceId NOT IN (SELECT TraceId FROM logs WHERE ${OF} AND Kind != 'log'))) ORDER BY Timestamp LIMIT 200
      ) WHERE name != '' ORDER BY Timestamp LIMIT 2 BY kind LIMIT 6`,
      { params },
    ),
  ]);
  if (!logs?.events && !spans?.events) return null;
  const both = [logs, spans].filter((one) => one !== undefined && one.events > 0) as Counted[];
  const values = Array<number>(STEPS).fill(0);
  const end = Math.floor(now / STEP);
  for (const { slot, n } of slots) if (slot > end - STEPS && slot <= end) values[STEPS - 1 - (end - slot)] = n;
  return {
    service,
    environment,
    events: both.reduce((sum, { events }) => sum + events, 0),
    first: Math.min(...both.map((one) => one.first)),
    last: Math.max(...both.map((one) => one.last)),
    values,
    seen: first,
    parts: PARTS.filter((part) => both.some((one) => one[part] > 0)),
  };
}

/** What reached Vigie since this page was opened: the app being connected, or the key that kept it out. */
export async function arrivals({ since, service, environment }: { since: number; service?: string; environment?: string }, actor: Actor, now = Date.now(), local = config.mode === "local") {
  const from = Math.max(since, now - HOUR / 2);
  const found = service && environment ? { service, environment } : await newOne(from, local);
  const came = found ? await whatCame(found, now) : null;
  const refusals = came ? [] : refusedSince(from).filter(({ project }) => holdsAcross(actor.access, "keys:manage", { project, environments: null }));
  return { now, came, refusals: refusals.slice(0, 3) };
}

/** Where an app sends, and where the tools of an agent are. `now` is this server's: a browser's clock may be wrong. */
export function whereToSend(now = Date.now()) {
  const base = new URL(config.publicUrl);
  const url = config.publicUrl.replace(/\/$/, "");
  const local = config.mode === "local";
  return { local, url, otlp: local ? `${base.protocol}//${base.hostname}:${config.ingestPort}` : `${url}/otlp`, now };
}
