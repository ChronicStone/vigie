import { actorOf } from "../auth.ts";
import { config } from "../config.ts";
import { fields, kindOfField } from "../access/personal.ts";
import { covers, nowReading } from "../access/reading.ts";
import { query } from "../lib/clickhouse.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { subscribeLive } from "../ingest/pipeline.ts";
import { buildsOf, readFields } from "../ingest/stacks.ts";
import { eventAsText, renderEvent, rowPhrases } from "../extensions/index.ts";
import { PROJECT_HEADER, whatTheyRead } from "./caller.ts";
import { cuts, HOT, KINDS, levelsOf, parseSearch, type Filter } from "./log-search.ts";
export { HOT, levelsOf, parseSearch, type Filter, type LogOp } from "./log-search.ts";
import { JOB_LINE, wantedOfJob } from "../lib/job-word.ts";
import { framesOf } from "../lib/error-signature.ts";
import { saysOf } from "../lib/line-says.ts";
import { tellsOf } from "../lib/line-tells.ts";
import { type Around, Reader } from "../definitions/looks.ts";
import { definitionsOf } from "../definitions/store.ts";
import { type Kinds, LISTS, numberSql } from "../lib/field-kinds.ts";
import { patternSql } from "./log-pattern.ts";
import { IS_LINE } from "../lib/counted.ts";
import { kindOf, levelOf, liveFilter } from "./log-match.ts";
import { dt, HttpError, route, scopeOf, scopeParams, where, type Scope, type ScopeInput } from "./http.ts";

const NUMERIC = new Set(["Status", "DurationMs", "DbQueries"]);

/** The app logs a failed task attempt at info level. Whoever filters on errors still wants to see it. */
export const LEVEL = "if(Outcome = 'failed' AND Kind = 'task', 'error', SeverityText)";

/** The kind of an event: one Vigie knows, or the name its app gave it. */
export const KIND = "if(Kind = 'operation', toString(Operation), toString(Kind))";
/** A kind asked for by its name alone goes by the two columns: the table is sorted by the first. */
const ofKind = (values: readonly string[], param: string) => (values.every((value) => KINDS.includes(value)) ? `Kind IN {${param}:Array(String)}` : `(Kind IN {${param}:Array(String)} OR (Kind = 'operation' AND Operation IN {${param}:Array(String)}))`);

/** The words of a search, wherever the line has them. */
export function saysSql(text: string, params: Record<string, unknown>, name = "text") {
  params[name] = text;
  const job = wantedOfJob(text);
  if (job) params[`${name}OfJob`] = job;
  return `(positionCaseInsensitive(Body, {${name}:String}) > 0 OR arrayExists(v -> positionCaseInsensitive(v, {${name}:String}) > 0, mapValues(LogAttributes))${job ? ` OR positionCaseInsensitive(${JOB_LINE}, {${name}OfJob:String}) > 0` : ""})`;
}

export type LogQuery = ScopeInput & { q?: string; filters?: Filter[]; /** One, or several with a comma. */ level?: string; kind?: string; /** The lines of one shape: see log-pattern.ts. */ pattern?: string };
/** Where the fields are: the columns that hold some, and the map that holds the rest. */
export type FilterOver = { columns: Record<string, string>; numeric: ReadonlySet<string>; map: string };
const LOGS: FilterOver = { columns: HOT, numeric: NUMERIC, map: "LogAttributes" };
/** Names come from any app: `prénom`, `x-request-id`, `$set`, `Total (net)`. They are given as parameters, and what no name has is refused all the same. */
const NAME = /^[^\p{C}`;'"\\]{1,300}$/u;
const named = (field: string) => (NAME.test(field) ? field : (() => { throw new HttpError(400, `Bad field name ${field}`); })());

const hidesPeople = (what = nowReading()) => typeof what !== "string" && what.people !== "shown";

/**
 * `lists`: the fields that hold a list there, when that is known (see `listsIn`). Otherwise each field is also looked for
 * inside the lists an event may have, which is right as well, and slower: no index can say that an event has none.
 */
export function filterSql(filters: Filter[], params: Record<string, any>, over: FilterOver = LOGS, lists?: ReadonlySet<string>) {
  const { columns, numeric: numbers, map } = over;
  return filters.map((filter, index) => {
    const name = `f${index}`;
    const key = `{${name}k:String}`;
    params[`${name}k`] = named(filter.field);
    const not = filter.op === "not" || filter.op === "not_contains" || filter.op === "missing";
    if (filter.op === "is" || filter.op === "not") params[name] = filter.values;
    else if (["gt", "gte", "lt", "lte"].includes(filter.op)) params[name] = Number(filter.values[0] ?? 0);
    else if (filter.op !== "exists" && filter.op !== "missing") params[name] = filter.values[0] ?? "";
    /** `text` is a column or a value taken out of a list. */
    const holds = (text: string, number: string, isThere: string) => {
      switch (filter.op) {
        case "is":
        case "not":
          return `${text} IN {${name}:Array(String)}`;
        case "contains":
        case "not_contains":
          return `positionCaseInsensitive(${text}, {${name}:String}) > 0`;
        case "starts":
          return `startsWith(${text}, {${name}:String})`;
        case "exists":
        case "missing":
          return isThere;
        default:
          // What does not have the field is not "less than 3".
          return `ifNull(${number} ${{ gt: ">", gte: ">=", lt: "<", lte: "<=" }[filter.op]} {${name}:Float64}, 0)`;
      }
    };
    const asked = (condition: string) => (not ? `NOT (${condition})` : condition);
    if (filter.field === "kind" && over === LOGS && filter.values.length && (filter.op === "is" || filter.op === "not")) return asked(ofKind(filter.values, name));
    const hot = filter.field === "kind" && over === LOGS ? KIND : columns[filter.field];
    const ofJob = hot === "Body" ? filter.values.map((value) => wantedOfJob(value) ?? value) : [];
    if (ofJob.length && filter.values.some(wantedOfJob)) {
      params[`${name}j`] = Array.isArray(params[name]) ? ofJob : ofJob[0];
      return asked(`(${holds("Body", "NULL", "")} OR ${holds(JOB_LINE, "NULL", "").replaceAll(`{${name}:`, `{${name}j:`)})`);
    }
    if (hot) {
      const text = numbers.has(hot) ? `toString(${hot})` : hot;
      return asked(holds(text, numbers.has(hot) ? hot : `toFloat64OrNull(${hot})`, `${text} != ''`));
    }
    const held = holds(`${map}[${key}]`, numberSql(key, map), `mapContains(${map}, ${key})`);
    if (map !== "LogAttributes") return asked(held);
    const plain = (filter.op === "is" || filter.op === "not") && filter.values.includes("null") ? `(${held} OR Kinds[${key}] = 'null')` : held;
    // Aliases stand for the fields of an event, not for what is inside a list: whoever sees aliases does not ask about people there.
    const inside = cuts(filter.field).filter(({ list, path }) => (!lists || lists.has(list)) && (path.length ? !hidesPeople() || !kindOfField(path.join(".")) : filter.op !== "exists" && filter.op !== "missing"));
    const each = inside.map(({ list, path }, i) => {
      const [listed, asks] = [`${name}l${i}`, path.map((_, at) => `{${name}p${i}_${at}:String}`)];
      params[listed] = list;
      path.forEach((part, at) => (params[`${name}p${i}_${at}`] = part));
      const raw = asks.length ? `JSONExtractRaw(one, ${asks.join(", ")})` : "one";
      const text = `if(startsWith(${raw}, '"'), JSONExtractString(${raw}), ${raw})`;
      return `(has(${LISTS}, {${listed}:String}) AND arrayExists(one -> ${holds(text, `if(startsWith(${raw}, '"'), NULL, toFloat64OrNull(${raw}))`, `${raw} NOT IN ('', 'null')`)}, JSONExtractArrayRaw(${map}[{${listed}:String}])))`;
    });
    return asked(each.length ? `(${[plain, ...each].join(" OR ")})` : plain);
  });
}

/** Which fields hold a list, among the events of a period. Null when no filter needs to know. */
export async function listsIn(input: LogQuery, scope: Scope): Promise<ReadonlySet<string> | undefined> {
  const filters = [...(input.filters ?? []), ...parseSearch(input.q ?? "").filters];
  if (filters.every(({ field }) => HOT[field])) return undefined;
  const rows = await query<{ name: string }>(`SELECT DISTINCT arrayJoin(${LISTS}) AS name FROM logs WHERE ${where(scope)}`, { params: scopeParams(scope) });
  return new Set(rows.map(({ name }) => name));
}

/** Which lines a page asks for. What is counted without its line is none. */
export function logFilter(input: LogQuery, scope: Scope, skipField?: string, lists?: ReadonlySet<string>) {
  const params: Record<string, any> = { ...scopeParams(scope) };
  const parts = [where(scope), IS_LINE];
  const parsed = parseSearch(input.q ?? "");
  // The same thing may be asked under two names: route and route.pattern.
  const column = (field: string) => HOT[field] ?? field;
  parts.push(...filterSql([...(input.filters ?? []), ...parsed.filters].filter((f) => skipField === undefined || column(f.field) !== column(skipField)), params, LOGS, lists));
  const levels = levelsOf(input.level);
  if (levels.length && skipField !== "level") {
    params.level = levels;
    parts.push(`${LEVEL} IN {level:Array(String)}`);
  }
  if (input.pattern) {
    parts.push(patternSql(input.pattern, params));
  }
  if (input.kind === "wide") parts.push("Kind != 'log'");
  if (input.kind === "plain") parts.push("Kind = 'log'");
  if (parsed.text) {
    parts.push(saysSql(parsed.text, params));
  }
  return { sql: parts.join(" AND "), params };
}

export type LogRow = { id: string; t: number; level: string; service: string; version: string; kind: string; body: string; method: string; route: string; status: number; duration: number; taskKind: string; outcome: string; attrs: Record<string, string> };
export const ROW = `EventId AS id, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS t, ${LEVEL} AS level, ServiceName AS service, ServiceVersion AS version, Kind AS kind, Body AS body, Method AS method, Route AS route, Status AS status, DurationMs AS duration, TaskKind AS taskKind, Outcome AS outcome, LogAttributes AS attrs`;
/** What a line has in the columns that were chosen. */
const cellsOf = (wanted: readonly string[], attrs: Record<string, string>, version: string) => wanted.map((field) => (Object.hasOwn(attrs, field) ? attrs[field]! : field === "version" ? version : ""));
const projectNow = () => { const what = nowReading(); return typeof what === "string" ? DEFAULT_PROJECT : what.project.id; };
export const readerOf = (env: string) => new Reader(definitionsOf(projectNow()).manifest, env);
/** Its title, and what the app chose to say of it, before what every line says. */
function lineSaid(reader: Reader, own: string, attrs: Record<string, string>, around: Around) {
  const read = reader.of(attrs, { ...around, message: own });
  const drawn = read.drawn();
  const body = drawn.title ?? own;
  const shows = read.blocks();
  return { body, ...(drawn.title && { /** Its words are those of the app, by their parts. */ titled: drawn.parts }), tells: tellsOf(attrs, body, drawn), ...(shows.length > 0 && { /** The definitions that have blocks for its page. */ shows }) };
}
const shape = ({ attrs, outcome, version, ...row }: LogRow, reader: Reader, wanted?: readonly string[]) => ({ ...row, ...lineSaid(reader, saysOf({ ...row, outcome, attrs }), attrs, { ...row, version, environment: reader.env }), phrases: rowPhrases(attrs, (prefix) => reader.says(attrs, prefix)), ...(wanted && { cells: cellsOf(wanted, attrs, version) }) });
export type LogListRow = ReturnType<typeof shape>;

/** `cells`: fields to have beside what every line says. */
export async function logRows({ cells, ...input }: LogQuery & { before?: number; limit?: number; cells?: readonly string[] }) {
  const { rows, next } = await newestRows<LogRow>(input, ROW);
  const reader = readerOf(input.env);
  return { rows: rows.map((row) => shape(row, reader, cells)), next };
}

/** `select` names what is read of each line: its time is `t`. */
export async function newestRows<T extends { t: number }>(input: LogQuery & { before?: number; limit?: number }, select: string, more: Record<string, unknown> = {}): Promise<{ rows: T[]; next: number | null }> {
  const scope = scopeOf(input);
  const { sql, params } = logFilter(input, scope, undefined, await listsIn(input, scope));
  const limit = Math.min(input.limit ?? 200, 1000);
  const to = Math.min(input.to, input.before ?? input.to);
  const newest = (from: number) => {
    const within = `Timestamp >= toDateTime64({since:String}, 3)${input.before ? " AND Timestamp < toDateTime64({before:String}, 3)" : ""}`;
    const first = `ORDER BY Timestamp DESC LIMIT ${limit}`;
    // To choose by a field, the store reads every field of every event. It would hold them all until it knows the newest:
    // over a million events of 150 fields that is more memory than a small server has. So it finds them, then reads them.
    const chosen = sql.includes("LogAttributes") ? `${where(scope)} AND EventId IN (SELECT EventId FROM logs WHERE ${sql} AND ${within} ${first})` : sql;
    return query<T>(`SELECT ${select} FROM logs WHERE ${chosen} AND ${within} ${first}`, { params: { ...more, ...params, since: dt(from), ...(input.before && { before: dt(input.before) }) } });
  };
  // What most people look for is in the last events: a short look there spares reading the whole period.
  const lately = to - (to - input.from) / 16;
  const last = sql.includes("LogAttributes") ? await newest(lately) : [];
  const rows = last.length === limit ? last : await newest(input.from);
  return { rows, next: rows.length === limit ? rows[rows.length - 1]!.t : null };
}

export type LevelPoint = { t: number; info: number; warn: number; error: number };

export async function logFacet(input: LogQuery & { field: string }) {
  const scope = scopeOf(input);
  const { sql, params } = logFilter(input, scope, named(input.field), await listsIn(input, scope));
  const hot = input.field === "kind" ? KIND : HOT[input.field];
  params.fk = input.field;
  const column = hot ? (NUMERIC.has(hot) ? `toString(${hot})` : hot) : "LogAttributes[{fk:String}]";
  return query<{ value: string; c: number }>(`SELECT ${column} AS value, count() AS c FROM logs WHERE ${sql} AND value != '' AND value != '0' GROUP BY value ORDER BY c DESC LIMIT 50`, { params });
}

export async function logFields(input: ScopeInput) {
  const scope = scopeOf(input);
  return query<{ field: string; c: number }>(`SELECT key AS field, count() AS c FROM (SELECT arrayJoin(mapKeys(LogAttributes)) AS key FROM logs WHERE ${where(scope)} AND ${IS_LINE} ORDER BY Timestamp DESC LIMIT 100000) GROUP BY key ORDER BY c DESC LIMIT 200`, { params: scopeParams(scope) });
}

export type EventRecord = { id: string; t: number; level: string; service: string; version: string; instance: string; environment: string; kind: string; body: string; method: string; route: string; status: number; duration: number; taskKind: string; taskId: string; outcome: string; traceId: string; spanId: string; fingerprint: string; attrs: Record<string, string>; kinds: Kinds; /** It is a line nowhere. */ counted: boolean };

export async function readEvent(id: string) {
  const [row] = await query<EventRecord>(
    `SELECT EventId AS id, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS t, SeverityText AS level, ServiceName AS service, ServiceVersion AS version, InstanceId AS instance, Environment AS environment, Kind AS kind, Body AS body, Method AS method, Route AS route, Status AS status, DurationMs AS duration, TaskKind AS taskKind, TaskId AS taskId, Outcome AS outcome, TraceId AS traceId, SpanId AS spanId, Fingerprint AS fingerprint, LogAttributes AS attrs, Kinds AS kinds, Counted AS counted FROM logs WHERE EventId = {id:String} LIMIT 1`,
    { params: { id } },
  );
  if (!row) throw new HttpError(404, "This event no longer exists.");
  const what = nowReading();
  // The map of its build may have come after it.
  readFields(typeof what === "string" ? DEFAULT_PROJECT : what.project.id, buildsOf({ ServiceName: row.service, ServiceVersion: row.version }, row.attrs), row.attrs);
  return row;
}

export async function logEvent(id: string) {
  const event = await readEvent(id);
  const reader = readerOf(event.environment);
  const says = (prefix: string) => reader.says(event.attrs, prefix);
  const view = renderEvent(event.attrs, says);
  const body = saysOf(event);
  const read = reader.of(event.attrs, { ...event, message: body, host: event.instance });
  const { used: _, ...drawn } = read.drawn();
  return { ...event, body, view, ...drawn, written: read.written(), frames: framesOf(view.error?.stack), summary: [read.text(), eventAsText(event.attrs, says)].filter(Boolean).join("\n") };
}

export const MOST_CELLS = 20;
/** Live tail over SSE. It never buffers without limit: a slow client is told that rows were left out, and asks the store for them. With each beat it asks again who is there: someone signed out, or whose rights changed, is sent no more. */
route("GET", "/api/live", "telemetry:read", ({ url, request, actor }) => {
  const env = url.searchParams.get("env") ?? config.mainEnvironment;
  const wanted = liveFilter({ q: url.searchParams.get("q") ?? "", level: url.searchParams.get("level") ?? "", services: url.searchParams.get("svc") ?? "", pattern: url.searchParams.get("pattern") ?? "" });
  const cells = url.searchParams.getAll("cell").slice(0, MOST_CELLS);
  const encoder = new TextEncoder();
  const may = nowReading();
  const project = request.headers.get(PROJECT_HEADER) ?? url.searchParams.get("project");
  const began = whatTheyRead(actor, project);
  let stop = () => {};
  let skipped = false;
  const stream = new ReadableStream({
    start(controller) {
      const send = (rows: any[]) => {
        let reader: Reader | undefined;
        const items = rows
          .filter((r) => r.Environment === env && !r.Counted && covers(may, r))
          // Filtered on what this person may see: an alias, never the id behind it.
          .map((r) => ({ r, a: fields(r.LogAttributes as Record<string, string>, env, may) }))
          .filter(({ r, a }) => wanted(r, a))
          .map(({ r, a }): LogListRow => {
            const told = { method: a.method ?? "", route: a["route.pattern"] ?? "", status: Number(a.status ?? 0), duration: Number(a.durationMs ?? 0), taskKind: a["task.kind"] ?? "" };
            reader ??= new Reader(definitionsOf(typeof may === "string" ? DEFAULT_PROJECT : may.project.id).manifest, env);
            return {
              id: r.EventId,
              t: Date.parse(`${String(r.Timestamp).slice(0, 23).replace(" ", "T")}Z`),
              level: levelOf(r, a),
              service: r.ServiceName,
              kind: kindOf(a),
              ...told,
              ...lineSaid(reader, saysOf({ body: r.Body, kind: kindOf(a), attrs: a }), a, { service: r.ServiceName, version: r.ServiceVersion, level: levelOf(r, a), environment: env, traceId: r.TraceId }),
              phrases: rowPhrases(a, (prefix) => reader!.says(a, prefix)),
              ...(cells.length > 0 && { cells: cellsOf(cells, a, r.ServiceVersion) }),
            };
          });
        if (!items.length) return;
        if ((controller.desiredSize ?? 1) <= 0) return void (skipped = true);
        controller.enqueue(encoder.encode(`${skipped ? "event: skipped\ndata: 1\n\n" : ""}data: ${JSON.stringify(items)}\n\n`));
        skipped = false;
      };
      const unsubscribe = subscribeLive(send);
      // The client counts from here: its stream is open once it reads this, and not at the first line.
      controller.enqueue(encoder.encode(": open\n\n"));
      const end = () => {
        stop();
        try {
          controller.close();
        } catch {}
      };
      const stillHere = async () => {
        const now = await actorOf(request);
        if (!now || whatTheyRead(now, project) !== began) return end();
        // It throws when the reader left meanwhile.
        controller.enqueue(encoder.encode(skipped ? "event: skipped\ndata: 1\n\n" : ": beat\n\n"));
        skipped = false;
      };
      const beat = setInterval(() => void stillHere().catch(end), 20_000);
      stop = () => {
        unsubscribe();
        clearInterval(beat);
      };
      request.signal.addEventListener("abort", end);
    },
    cancel() {
      stop();
    },
  });
  return new Response(stream, { headers: { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" } });
});
