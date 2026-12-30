import { issueOf, partsOf } from "../state/grouping.ts";
import { type EntityJson, type IdJson, type ScreenName } from "../../sdk/json/index.ts";
import { dt } from "../api/http.ts";
import { query } from "../lib/clickhouse.ts";

/** What was sent with one thing, by attribute. All of it text, as it is kept. */
export type Values = Readonly<Record<string, string>>;
export type Moment = { env: string; from: number; to: number; /** What a flow follows counts from here on, when it was still under way in the period. */ since?: number };

const DAY = 86_400_000;
/** The column holds it when the attribute was not sent. */
const COLUMNS = {
  trace: "TraceId",
  "service.name": "ServiceName",
  "service.version": "ServiceVersion",
  "task.id": "TaskId",
  "task.kind": "TaskKind",
  "user.id": "UserId",
  method: "Method",
  "route.pattern": "Route",
  status: "if(Status = 0, '', toString(Status))",
  durationMs: "if(DurationMs = 0, '', toString(DurationMs))",
  outcome: "Outcome",
  severity: "SeverityText",
  body: "Body",
};
const names = Object.keys(COLUMNS);
/** Known of every event, sent or not. */
export const isColumn = (attribute: string) => Object.hasOwn(COLUMNS, attribute);
const READ = `${Object.values(COLUMNS).map((column, i) => `${column} AS c${i}`).join(", ")}, LogAttributes AS attributes`;
type Row = { attributes: Values } & Record<`c${number}`, string>;
const valuesOf = ({ attributes, ...columns }: Row): Values => ({ ...Object.fromEntries(names.flatMap((name, i) => (columns[`c${i}`] ? [[name, columns[`c${i}`]!]] : []))), ...attributes });

/** Which events speak of the thing a screen is about, the newest last. An attempt says more than the note that queued it. */
const FIND: Partial<Record<ScreenName, string>> = {
  run: "TaskId = {id:String}",
  request: "TraceId = {id:String} AND Kind = 'request'",
  issue: "Fingerprint IN {parts:Array(String)}",
  log: "EventId = {id:String}",
};

/**
 * What is known of the thing on the screen, from what the app sent about it. Everything reads within the limits of whoever
 * asks, and people they may not know are aliases already.
 */
export async function valuesOn(screen: ScreenName, id: string, { env, from, to }: Moment): Promise<Values> {
  if (screen === "step") return stepValues(id, env);
  const find = FIND[screen];
  if (!find) return {};
  // Its address can be opened days later, with any period on screen.
  const params = { id, ...(screen === "issue" && { parts: partsOf(issueOf(id)) }), env, from: dt(Math.min(from, Date.now() - 30 * DAY)), to: dt(Math.max(to, Date.now())) };
  const rows = await query<Row>(`SELECT ${READ} FROM logs WHERE ${find} AND Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) ORDER BY (Kind = 'task') DESC, Timestamp DESC LIMIT 20`, { params, timeout: 8 });
  return Object.assign({}, ...rows.toReversed().map(valuesOf)) as Values;
}

/** The same for many runs or requests at once, and only these attributes of each. */
export async function valuesOfEach(screen: "run" | "request", ids: readonly string[], asked: readonly string[], { env, from, to }: Moment): Promise<Map<string, Values>> {
  const [id, kind] = screen === "run" ? ["TaskId", "task"] : ["TraceId", "request"];
  const read = READ.replace("LogAttributes AS attributes", "mapFilter((name, _) -> has({asked:Array(String)}, name), LogAttributes) AS attributes");
  const rows = await query<Row & { id: string }>(
    `SELECT ${id} AS id, ${read} FROM logs WHERE ${id} IN {ids:Array(String)} AND Kind = {kind:String} AND Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) ORDER BY Timestamp DESC LIMIT 1 BY ${id}`,
    { params: { ids: [...new Set(ids)], asked: [...asked], kind, env, from: dt(from), to: dt(to) }, timeout: 8 },
  );
  return new Map(rows.map((row) => [row.id, valuesOf(row)]));
}

/** A step of a trace is named "trace:span". */
async function stepValues(id: string, env: string): Promise<Values> {
  const [trace = "", span = ""] = id.split(":");
  const rows = await query<{ attributes: Values; service: string; version: string; ms: string; status: string }>("SELECT SpanAttributes AS attributes, ServiceName AS service, ServiceVersion AS version, toString(Duration / 1e6) AS ms, StatusCode AS status FROM spans WHERE TraceId = {trace:String} AND SpanId = {span:String} AND Environment = {env:String} LIMIT 1", { params: { trace, span, env }, timeout: 8 });
  const [row] = rows;
  return row ? { ...row.attributes, trace, "service.name": row.service, "service.version": row.version, durationMs: row.ms, outcome: row.status === "Error" ? "failed" : "succeeded" } : {};
}

// ── A thing of the business ──────────────────────────────────────────────────────────────────────────────────────────

/** Places a job's payload and a route's parameters are sent under. An id is one there too. */
const INSIDE = ["task.payload.", "route.params."];
type Held = { attribute: string; before: string; after: string; /** What must be said beside it, for it to be this kind of thing. */ when: readonly (readonly [attribute: string, value: string])[] };
const heldIn = (id: IdJson): Held[] => {
  if (typeof id === "string") return [id, ...(id.includes(".") ? [] : INSIDE.map((place) => place + id))].map((attribute) => ({ attribute, before: "", after: "", when: [] }));
  const [before = "", after = ""] = (id.as ?? "*").split("*");
  return [{ attribute: id.in, before, after, when: Object.entries(id.when ?? {}) }];
};
export const placesOf = ({ ids }: Pick<EntityJson, "ids">): Held[] => ids.flatMap(heldIn);

/** The id in an attribute, when it holds one. `beside`: what was said with it. Without that, nothing tells what an id that has a `when` is of. */
export function idIn({ before, after, when }: Held, value: string, beside: (attribute: string) => unknown = () => undefined): string | undefined {
  if (when.some(([attribute, wanted]) => String(beside(attribute) ?? "") !== wanted)) return undefined;
  if (value.length <= before.length + after.length || !value.startsWith(before) || !value.endsWith(after)) return undefined;
  return value.slice(before.length, value.length - after.length);
}

/** The same for a question: ` AND` each of what must be said beside it, for the place `i`. */
const besides = ({ when }: Held, i: number) => when.map((_, k) => ` AND LogAttributes[{w${i}_${k}:String}] = {u${i}_${k}:String}`).join("");
const besideOf = (places: readonly Held[]) => Object.fromEntries(places.flatMap(({ when }, i) => when.flatMap(([attribute, value], k) => [[`w${i}_${k}`, attribute], [`u${i}_${k}`, value]])));

/** The condition that an event speaks of this one, and its parameters. */
export function speaksOf(entity: Pick<EntityJson, "ids">, id: string) {
  const places = placesOf(entity);
  return {
    sql: `(${places.map((place, i) => `(LogAttributes[{a${i}:String}] = {v${i}:String}${besides(place, i)})`).join(" OR ")})`,
    params: { ...besideOf(places), ...Object.fromEntries(places.flatMap(({ attribute, before, after }, i) => [[`a${i}`, attribute], [`v${i}`, before + id + after]])) } as Record<string, string>,
  };
}

export type Told = { t: number; id: string; kind: string; task: string; trace: string; fingerprint: string; name: string; route: string; job: string; outcome: string; status: number; ms: number; says: string; values: Values };
/** Everything the app said about one thing, the newest first. */
export async function storyOf(entity: Pick<EntityJson, "ids">, id: string, { env, from, to }: Moment, limit = 500): Promise<Told[]> {
  const { sql, params } = speaksOf(entity, id);
  const rows = await query<Omit<Told, "values"> & { attributes: Values }>(
    `SELECT toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS t, EventId AS id, Kind AS kind, TaskId AS task, TraceId AS trace, Fingerprint AS fingerprint, Operation AS name, if(Route = '', '', concat(Method, ' ', Route)) AS route, TaskKind AS job, Outcome AS outcome, Status AS status, DurationMs AS ms, Body AS says, LogAttributes AS attributes
     FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND ${sql} ORDER BY Timestamp DESC LIMIT {limit:UInt32}`,
    { params: { ...params, env, from: dt(from), to: dt(to), limit }, timeout: 10 },
  );
  return rows.map(({ attributes, ...row }) => ({ ...row, values: attributes }));
}

export type Seen = { id: string; last: number; events: number; /** Jobs and calls about it whose last word is a failure. One that worked when it was tried again, or will be tried again, is not counted. */ failed: number; /** Those jobs and calls. */ broke: string[]; /** How many of all of them have one. */ failing: number; /** How many there are, shown or not. */ of: number };
/** The ones the app spoke of lately, the newest first. `holds`: only those whose id has this in it. `after`: past so many of them. `broken`: only those with a failure that stands. */
export async function seenLately(entity: Pick<EntityJson, "ids">, { env, from, to }: Moment, limit = 200, holds = "", after = 0, broken = false): Promise<Seen[]> {
  const places = placesOf(entity);
  const bytes = (text: string) => Buffer.byteLength(text);
  const each = places.map(({ before, after, ...rest }, i) => `if(LogAttributes[{a${i}:String}] LIKE {l${i}:String}${besides({ before, after, ...rest }, i)}, substring(LogAttributes[{a${i}:String}], ${bytes(before) + 1}, length(LogAttributes[{a${i}:String}]) - ${bytes(before + after)}), '')`);
  const like = (text: string) => text.replace(/[\\%_]/g, "\\$&");
  const params = { ...besideOf(places), ...Object.fromEntries(places.flatMap(({ attribute, before, after }, i) => [[`a${i}`, attribute], [`l${i}`, `${like(before)}_%${like(after)}`]])) } as Record<string, string>;
  return query<Seen>(
    `SELECT which AS id, max(latest) AS last, sum(many) AS events, countIf(ended = 'failed') AS failed, groupArrayIf(20)(work, ended = 'failed') AS broke, countIf(failed > 0) OVER () AS failing, count() OVER () AS of
     FROM (SELECT which, work, max(toUnixTimestamp64Milli(toDateTime64(Timestamp, 3))) AS latest, count() AS many, argMax(result, Timestamp) AS ended FROM (SELECT Timestamp, if(LogAttributes['task.retryAt'] != '' OR LogAttributes['taskOutcome.type'] = 'RETRY', 'again', Outcome) AS result, if(TaskKind != '', TaskKind, Operation) AS work, arrayFirst(x -> x != '', [${each.join(", ")}]) AS which FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3)) WHERE which != '' AND ({holds:String} = '' OR positionCaseInsensitive(which, {holds:String}) > 0) GROUP BY which, work) GROUP BY which HAVING {broken:Bool} = false OR failed > 0 ORDER BY last DESC, id LIMIT {limit:UInt32} OFFSET {after:UInt32}`,
    { params: { ...params, env, from: dt(from), to: dt(to), limit, holds, after, broken }, timeout: 10 },
  );
}
