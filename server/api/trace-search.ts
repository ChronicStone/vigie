import { ownNames } from "../lib/own-names.ts";
import { accountsLike, peopleLike } from "../lib/appdb.ts";
import { CACHE_CALL_OF, TABLE_OF } from "../lib/said-calls.ts";
import { type Filter, parseSearch } from "./log-search.ts";
import { filterSql, type FilterOver } from "./logs.ts";
import { where, type Scope } from "./http.ts";
import { refusedFrom } from "../lib/failed-call.ts";

/** What began a trace: its first span, or the first one of this service when the caller is not ours to see. */
export const ENTRY = "Begins";
export const FAILED = "(StatusCode = 'Error' OR HttpStatus >= 500)";
/** As `failed` of answers/trace-steps.ts: a refusal counts for what called, not for what refused. */
const FELL = `(StatusCode = 'Error' OR ${refusedFrom("if(SpanKind = 'Server', 500, 400)")})`;

const attribute = (...keys: string[]) => `coalesce(${keys.map((key) => `nullIf(SpanAttributes['${key}'], '')`).join(", ")}, '')`;
const MODEL = attribute("gen_ai.request.model", "gen_ai.response.model", "ai.model.id");
/** `kindOf` and `nameOf` of answers/trace-steps.ts, for the store. test/integration/trace-list.test.ts holds them together. */
export const KIND = `multiIf(SpanAttributes['db.system'] = 'redis', 'cache', DbStatement != '' OR SpanAttributes['db.system'] != '', 'database', ${MODEL} != '', 'model', PeerHost != '' AND SpanKind != 'Server', 'provider', 'code')`;
export const STEP = `multiIf(${KIND} = 'database' AND DbStatement != '', trimBoth(concat(upper(extract(DbStatement, '^\\\\s*(\\\\S+)')), ' ', ${TABLE_OF("DbStatement")})), ${KIND} = 'cache', ${CACHE_CALL_OF("coalesce(nullIf(SpanAttributes['redis.command'], ''), nullIf(DbStatement, ''), SpanName)")}, ${KIND} = 'model', ${MODEL}, ${KIND} = 'provider', replaceRegexpOne(PeerHost, '^(?:api|www)\\\\.', ''), replaceRegexpOne(SpanName, '^task ', ''))`;
const SAID = "trimBoth(replaceRegexpOne(StatusMessage, '^(?i)HTTP\\\\s+', ''))";
/** What broke a trace, from its spans that fell: the last to begin is the deepest. "402 card_declined". */
export const WHY = `argMaxIf(if(HttpStatus = 0 OR startsWith(${SAID}, toString(HttpStatus)), if(${SAID} = '', 'Failed', ${SAID}), trimBoth(concat(toString(HttpStatus), ' ', ${SAID}))), Timestamp, ${FELL})`;
/** The step that took the longest, all its calls together. Empty when it was the work itself, outside of any step. */
const slowest = (time: string, only = "") => `SELECT TraceId, argMax(name, spent) AS step, max(spent) AS ms, sum(spent) AS all FROM (SELECT TraceId, ${STEP} AS name, sum(Duration) AS spent FROM spans WHERE ${time} AND ${KIND} != 'code' ${only} GROUP BY TraceId, name) GROUP BY TraceId`;
export const slowestOf = (time: string) => slowest(time);

const COLUMNS: Record<string, string> = ownNames({
  route: "HttpRoute", job: "TaskKind", "task.kind": "TaskKind", run: "TaskId", "task.id": "TaskId", host: "InstanceId", release: "ServiceVersion", version: "ServiceVersion", service: "ServiceName", status: "HttpStatus",
  trace: "TraceId", method: "SpanAttributes['http.request.method']", "user.id": "UserId", "workspace.accountId": "AccountId", took: "Duration / 1e6",
});
const SPANS: FilterOver = { columns: COLUMNS, numeric: new Set(["HttpStatus", "Duration / 1e6"]), map: "SpanAttributes" };

const UNITS: Record<string, number> = ownNames({ ms: 1, s: 1000, min: 60_000, h: 3_600_000 });
/** "1.5s", "300", "2 min", in ms. */
const lengthOf = (value: string) => { const [, n, unit = "ms"] = /^([\d.]+)\s*(ms|s|min|h)?$/.exec(value.trim()) ?? []; return n === undefined ? null : Number(n) * UNITS[unit]!; };

export type TraceSearch = { sql: string; params: Record<string, unknown> };
/**
 * Reads what is typed over the traces: `route:/checkout took:>1s failed`.
 * `error:`, `step:` and `slowest:` are about what is inside a trace, `customer:` and `person:` take a name.
 */
export function traceSearch(text: string, scope: Scope): TraceSearch {
  const { filters, text: words } = parseSearch(text.replace(/(^|\s)([\w.-]+):(>=|<=|>|<)/g, "$1$2$3"));
  const params: Record<string, unknown> = {};
  const parts: string[] = [];
  const time = where({ ...scope, services: [] });
  let n = 0;
  const hold = (value: unknown) => { params[`s${n}`] = value; return `s${n++}`; };
  const plain: Filter[] = [];
  for (const filter of filters) {
    const value = filter.values[0] ?? "";
    const not = filter.op === "not" || filter.op === "not_contains" || filter.op === "missing" ? "NOT " : "";
    const inside = (rest: string) => parts.push(`${not}TraceId IN (SELECT TraceId FROM spans WHERE ${time} ${rest})`);
    const { field, op } = filter;
    const any = op === "exists" || op === "missing";
    if (field === "took" || field === "duration") {
      const ms = lengthOf(value);
      if (ms !== null) plain.push({ field: "took", op: op === "is" ? "gte" : op, values: [String(ms)] });
    } else if (field === "error" || field === "cause") inside(any ? `AND ${FELL}` : `AND ${FELL} GROUP BY TraceId HAVING positionCaseInsensitive(${WHY}, {${hold(value)}:String}) > 0`);
    else if (field === "step") inside(`AND positionCaseInsensitive(${STEP}, {${hold(value)}:String}) > 0`);
    else if (field === "slowest") {
      const name = `{${hold(value)}:String}`;
      parts.push(`${not}TraceId IN (SELECT TraceId FROM (${slowest(time, `AND TraceId IN (SELECT TraceId FROM spans WHERE ${time} AND ${STEP} = ${name})`)}) WHERE step = ${name})`);
    }
    else if (field === "customer" && !any) parts.push(`${not}(AccountId IN {${hold([value, ...accountsLike(value)])}:Array(String)})`);
    else if (field === "person" && !any) parts.push(`${not}(UserId IN {${hold([value, ...peopleLike(value)])}:Array(String)})`);
    // `/checkout` finds the route that ends there, `/v1/orders` is not `/v1/orders/:id`.
    else if (field === "route" && (op === "is" || op === "not")) parts.push(`${not}endsWith(HttpRoute, {${hold(value)}:String})`);
    else plain.push({ ...filter, field: field === "customer" ? "workspace.accountId" : field === "person" ? "user.id" : field });
  }
  parts.push(...filterSql(plain, params, SPANS));
  const free = words.split(/\s+/).filter((word) => { if (word !== "failed") return true; parts.push(FAILED); return false; }).join(" ");
  if (free) {
    const name = hold(free);
    parts.push(`(positionCaseInsensitive(SpanName, {${name}:String}) > 0 OR TraceId = {${name}:String} OR AccountId IN {${hold([free, ...accountsLike(free)])}:Array(String)} OR UserId IN {${hold([free, ...peopleLike(free)])}:Array(String)})`);
  }
  return { sql: parts.join(" AND "), params };
}
