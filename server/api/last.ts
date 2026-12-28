import { DEFAULT_PROJECT } from "../access/store.ts";
import { type Moment, seenLately } from "../definitions/one.ts";
import { entityOf } from "../definitions/things.ts";
import { query } from "../lib/clickhouse.ts";
import { flowsLast } from "./flows-last.ts";
import { type Actor } from "./http.ts";
import { projectHere } from "./place.ts";
import { OUT } from "./providers.ts";

/** What a page can be empty of. */
export type Part = "event" | "work" | "trace" | "query" | "run" | "request" | "call" | "customer" | "thing" | "flow" | "view";
const READ = {
  event: "SELECT max(Timestamp) AS last FROM logs WHERE Environment = {env:String}",
  /** What Home counts. An app that only writes lines has none. */
  work: "SELECT greatest((SELECT max(Minute) FROM req_1m WHERE Environment = {env:String}), (SELECT max(Minute) FROM task_1m WHERE Environment = {env:String})) AS last",
  trace: "SELECT max(Timestamp) AS last FROM spans WHERE Environment = {env:String}",
  request: "SELECT max(Minute) AS last FROM req_1m WHERE Environment = {env:String} AND Route != ''",
  call: `SELECT max(Timestamp) AS last FROM spans WHERE Environment = {env:String} AND ${OUT}`,
  query: "SELECT max(Minute) AS last FROM query_1m WHERE Environment = {env:String}",
  run: "SELECT max(Minute) AS last FROM task_1m WHERE Environment = {env:String}",
  customer: "SELECT max(Timestamp) AS last FROM logs WHERE Environment = {env:String} AND UserId != ''",
  /** A page of a site that somebody saw: the server writes lines without them. */
  view: "SELECT max(Timestamp) AS last FROM logs WHERE Environment = {env:String} AND Operation = 'page.viewed'",
};
/** Anything at all. A sensor sends no line: only what it reads. */
const SENDS = `SELECT 1 AS last FROM (${["logs", "spans", "metrics_gauge", "metrics_sum", "metrics_histogram"].map((table) => `SELECT 1 FROM ${table} WHERE Environment = {env:String} LIMIT 1`).join(" UNION ALL ")})`;
const KEPT = 90 * 86_400_000;

/**
 * When the last one of these came, 0 when none ever did, and whether this environment sends anything at all.
 * A page asks it only when it has nothing to show: the answer is where to look, or what to add.
 */
export async function lastOf({ env, part, entity, by, now = Date.now() }: { env: string; part: Part; /** Which kind of thing, or the runs of which job. */ entity?: string; /** Who asks: of flows. */ by?: Actor; now?: number }) {
  const at = async (sql: string) => (await query<{ last: number }>(`SELECT toUnixTimestamp(last) * 1000 AS last FROM (${sql})`, { params: { env, job: entity ?? "" }, timeout: 8 }))[0]?.last ?? 0;
  const newest = async () => {
    if (part === "flow") return by ? Math.max(0, ...Object.values(await flowsLast({ env, now }, by))) : 0;
    if (part === "run" && entity) return at(`${READ.run} AND TaskKind = {job:String}`);
    if (part !== "thing") return at(READ[part]);
    const lately: Moment = { env, from: now - KEPT, to: now };
    return entity ? ((await seenLately(entityOf(projectHere() ?? DEFAULT_PROJECT, entity), lately, 1))[0]?.last ?? 0) : 0;
  };
  const [last, any] = await Promise.all([newest(), query(SENDS, { params: { env }, timeout: 8 })]);
  return { last, sends: any.length > 0 };
}
