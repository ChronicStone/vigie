import { heldIn } from "../access/can.ts";
import { nowReading } from "../access/reading.ts";
import { config } from "../config.ts";
import { pipelineHealth, servicesWithTooManyLabels } from "../ingest/pipeline.ts";
import { appDb, loadPeople, personName } from "../lib/appdb.ts";
import { ping, query } from "../lib/clickhouse.ts";
import { uncounted } from "../state/uncounted.ts";
import { readable } from "../state/readable.ts";
import { pageList } from "./dashboards.ts";
import { firstEvent } from "./first-event.ts";
import type { Actor } from "./http.ts";
import { keep } from "./keep.ts";
import { leftOut } from "./left-out.ts";
import { projectHere } from "./place.ts";
import { queueBoard } from "./queues.ts";

const [SECOND, HOUR] = [1000, 3_600_000];
/** Two people who may not read the same environments must not share a list of them. */
const environmentsRead = () => { const what = nowReading(); return typeof what === "string" ? what : what.environments ? [...what.environments].toSorted((a, b) => a.localeCompare(b)).join() : "all"; };

/** How long the frame waits for what only the store knows. What comes later is there for the next question, a moment after. */
const PATIENCE = 2 * SECOND;
const soon = <T>(asked: Promise<T>) => Promise.race([asked, Bun.sleep(PATIENCE).then(() => undefined)]);

/** What is around every page: who reads it, what sends, and how many things wait in each place. */
export async function shell({ env }: { env: string }, actor: Actor) {
  const place = projectHere() ?? "";
  const reads = nowReading();
  // Who is here, what they may do and what is open are in Vigie's own files: they never wait for the store, nor go with it.
  let unread: string | null = null;
  const [seen, stuck, first, there] = await Promise.all([
    soon(keep(`sends ${place} ${environmentsRead()}`, 60 * SECOND, () => query<{ service: string; environment: string }>("SELECT DISTINCT ServiceName AS service, Environment AS environment FROM logs WHERE Timestamp >= now() - INTERVAL 7 DAY ORDER BY service"))).catch((error: Error) => { unread = error.message.replace(/^\d{3}\|/, ""); return []; }),
    // The same queues as those Home and Jobs show in red. Without them the frame still stands.
    soon(keep(`stuck ${place} ${env}`, 20 * SECOND, async () => (await queueBoard({ env, from: Date.now() - 6 * HOUR, to: Date.now() })).queues.filter(({ late, blocker }) => late || blocker).length)).catch(() => null),
    typeof reads === "string" ? null : soon(firstEvent(reads.project, env)),
    soon(ping()),
    soon(loadPeople()),
  ]);
  if (!seen && !there) unread = "ClickHouse does not answer.";
  const count = (sql: string, ...args: string[]) => readable().query<{ n: number }, string[]>(sql).get(...args)?.n ?? 0;
  const { lastEventAt, flushErrors, spooled, lastError } = pipelineHealth();
  return {
    me: { id: actor.id, name: personName(actor.id) || actor.name, may: heldIn(actor.access, projectHere()) },
    mode: config.mode,
    /** Why nothing can be read now. */
    unread,
    /** The store is slow: what it knows is not all here. */
    isPart: [seen, stuck, first].includes(undefined),
    services: [...new Set(seen?.map(({ service }) => service))],
    first: first ?? null,
    environments: [...new Set(seen?.map(({ environment }) => environment))],
    badges: { issues: count("SELECT count(*) AS n FROM issues WHERE status = 'open' AND environment = ?", env), /* Alerts watch one environment: in another there are none. */ alerts: env === config.alertEnvironment ? count("SELECT count(*) AS n FROM alerts WHERE state = 'firing' AND paused = 0") : 0, tasks: stuck ?? null },
    /** The one environment alerts watch, whichever is on screen. */
    watched: config.alertEnvironment,
    pages: pageList(),
    ingest: { lastEventAt, flushErrors, spooled, lastError, tooManyLabels: servicesWithTooManyLabels(typeof reads === "string" ? "" : reads.project.dataKey) },
    /** Just after an upgrade: a longer period misses what came before these days. */
    uncounted: { ...uncounted },
    /** What the project does not keep: whoever looks for an event must be able to know it was let go. */
    leftOut: leftOut().rules.map(({ kind, name, keep, n }) => ({ kind, name, keep, n })),
    ai: Boolean(config.ai.apiKey),
    appDb: Boolean(appDb()),
  };
}
