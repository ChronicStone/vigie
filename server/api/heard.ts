import { HERE } from "../ingest/origin.ts";
import { reading } from "../access/reading.ts";
import { query } from "../lib/clickhouse.ts";
import { listeningWith } from "../state/links.ts";
import { dt, route } from "./http.ts";

const HOUR = 3_600_000;
/**
 * The first request of an app since a moment: what `vigie init` waits for before it says that Vigie heard it. `service` is
 * what the app calls itself, which its own OpenTelemetry may have decided long before.
 */
export type Heard = { request: { service: string; name: string; at: number } | null };
async function firstRequest(service: string, since: number): Promise<Heard> {
  const when = "WHERE Timestamp >= toDateTime64({before:String}, 3) AND Timestamp < toDateTime64({from:String}, 3)";
  // By its name, or one that nobody heard in the hour before.
  const here = `Timestamp >= toDateTime64({from:String}, 3) AND (ServiceName = {service:String} OR ServiceName NOT IN (SELECT DISTINCT ServiceName FROM logs ${when} UNION DISTINCT SELECT DISTINCT ServiceName FROM spans ${when}))`;
  const [request] = await query<{ service: string; name: string; at: number }>(
    `SELECT service, name, toUnixTimestamp64Milli(toDateTime64(at, 3)) AS at FROM (
      SELECT ServiceName AS service, concat(Method, ' ', if(Route != '', Route, LogAttributes['path'])) AS name, Timestamp AS at FROM logs WHERE ${here} AND Kind = 'request' ORDER BY ServiceName = {service:String} DESC, Timestamp LIMIT 1
      UNION ALL SELECT ServiceName, SpanName, Timestamp FROM spans WHERE ${here} AND SpanKind = 'Server' ORDER BY ServiceName = {service:String} DESC, Timestamp LIMIT 1
    ) ORDER BY service = {service:String} DESC, at LIMIT 1`,
    { params: { service, from: dt(since), before: dt(since - HOUR) } },
  );
  return { request: request ?? null };
}

/** For an installer that was given a key. It learns no more than whether the app it installed was heard. Null: it was given none, or long ago. */
export async function heardWith(secret: string, service: string): Promise<Heard | null> {
  const listening = listeningWith(secret);
  if (!listening) return null;
  const { environment, since } = listening;
  return reading({ project: HERE.project, environments: environment ? new Set([environment]) : null }, () => firstRequest(service, since));
}

/** On one's own machine, where nobody is asked for a key. */
route("GET", "/api/heard", "telemetry:read", async ({ url }) => {
  const [service, since] = [url.searchParams.get("service") ?? "", Number(url.searchParams.get("since"))];
  return Response.json(await firstRequest(service, Number.isFinite(since) ? since : Date.now()));
});

export type Arrived = { arrived: { service: string; environment: string; last: number }[] };
/** Who sent something since then: what `vigie doctor` lays beside the apps of a folder. */
route("GET", "/api/arrived", "telemetry:read", async ({ url }) => {
  const asked = Number(url.searchParams.get("since"));
  const since = Math.max(asked || 0, Date.now() - 7 * 24 * HOUR);
  const from = "WHERE Timestamp >= toDateTime64({since:String}, 3) GROUP BY service, environment";
  const arrived = await query<Arrived["arrived"][number]>(
    `SELECT service, environment, max(at) AS last FROM (
      SELECT ServiceName AS service, Environment AS environment, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS at FROM logs ${from}
      UNION ALL SELECT ServiceName, Environment, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) FROM spans ${from.replace("service, environment", "ServiceName, Environment")}
    ) GROUP BY service, environment ORDER BY service, last DESC LIMIT 1000`,
    { params: { since: dt(since) } },
  );
  return Response.json({ arrived } satisfies Arrived);
});
