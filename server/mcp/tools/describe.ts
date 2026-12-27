import { z } from "zod";
import { type FieldJson } from "../../../sdk/json/index.ts";
import { dbStructure, dbTables, type DbColumn } from "../../api/database.ts";
import { logFields } from "../../api/logs.ts";
import { catalog } from "../../api/catalog.ts";
import { CONSOLE_TABLES, metricAttributes } from "../../api/metrics.ts";
import { suggest } from "../../contract/suggest.ts";
import { asNames } from "../../lib/as-name.ts";
import { forAgent } from "../../definitions/words.ts";
import { appColumns, needsAppHere } from "../app-data.ts";
import { filled } from "../envelope.ts";
import { environmentSaid, mayHere } from "../place.ts";
import { refuse } from "../refuse.ts";
import { scopeIn } from "../search.ts";
import { type Call, type Result, tool } from "../tool.ts";
import { signals } from "../vocabulary.ts";

const SAYS: Record<string, string> = {
  events: "One row per event the app reported, the fullest view of logs",
  requests: "One row per request the app answered",
  task_attempts: "One row per try of a job",
  queries: "One row per SQL statement the app ran",
  provider_calls: "One row per call to an outside service",
  task_mirror: "Each job as the app's own table has it, waiting ones included. State GONE: the app deleted it before it was done",
  switch_changes: "Who turned a feature on or off",
  spans: "Every timed step of every trace",
  logs: "Every log line and event, as it was sent",
  metrics_gauge: "Levels read now and then, such as memory",
  metrics_sum: "Counters. sum(Added) is how much was counted. Value is as it was sent: with AggregationTemporality 2, all since the app started",
  metrics_histogram: "Durations and sizes, in buckets. sum(NewCount) and sum(NewSum) are how many and how much. The rest is as it was sent: with AggregationTemporality 2, all since the app started",
  req_1m: "Requests, per minute and route. Fast over months",
  task_1m: "Tries of jobs, per minute and kind. Fast over months",
  query_1m: "SQL statements, per minute",
  trace_index: "One row per trace: start, end, errors",
  run_events: "What was said of each job: recorded, started, ended",
  edges_5m: "Which service calls which, per 5 minutes",
};

export const describeTool = tool({
  name: "describe",
  about: "What can be asked. With nothing: the metrics, events, jobs and flows of this app in its own words, the names query takes, and the tables. With words: those called so. With a table or a name: its fields or columns, their types and an example. Call it before sql or query instead of guessing a name.",
  needs: { argument: "source", otherwise: "telemetry", of: { telemetry: "telemetry:read", app: "app-data:read" } },
  input: z.strictObject({
    source: z.enum(["telemetry", "app"]).default("telemetry").describe("telemetry, or app for the application's database."),
    table: z.string().optional().describe("A table, or a name query takes, such as requests or event:checkout.paid."),
    words: z.string().optional().describe("Part of the name of a metric, an event, a job, a route or a flow, as people say it: paid orders."),
  }),
  async run({ source, table, words }, call) {
    if (source === "app") return onApp(table, call);
    if (table) return (await metricNamed(table, call)) ?? telemetryTable(table, call);
    return words === undefined ? telemetry(call) : { ...(await metrics(words, call)), next: "query, with one of these as from" };
  },
});

async function onApp(table: string | undefined, call: Call): Promise<Result> {
  needsAppHere(call);
  const tables = await appColumns();
  const secrets = "Columns that hold passwords, tokens and keys are never listed or read.";
  if (!table) return { data: (await dbTables({ source: "pg" }, call.actor)).filter(({ name }) => tables[name]).map(({ name, rows }) => ({ table: name, rows, columns: tables[name]!.length })), notes: ["The number of rows is Postgres' own estimate.", secrets], next: "describe with a table to see its columns" };
  if (!Object.hasOwn(tables, table)) refuse(`There is no table "${table}".`, suggest(table, Object.keys(tables)));
  const { columns, indexes } = await dbStructure({ source: "pg", table }, call.actor);
  return {
    data: { table, columns: columns.map((column) => filled({ name: column.name, type: column.type, nullable: column.nullable || undefined, values: column.enum, points: column.references && `${column.references.table}.${column.references.column}`, key: column.primary || undefined })), indexes: indexes.map(({ columns: on, note }) => [on, note].filter(Boolean).join(", ")), example: Object.fromEntries(columns.map((column) => [column.name, exampleOf(column)])) },
    notes: ["The example is invented by Vigie. It is not a row of the table.", secrets, ...(columns.some(({ name }) => /[A-Z]/.test(name)) ? ['Names with capitals need quotes: "accountId".'] : [])],
  };
}

/** What people call things here, with the name to give back. The same words as on the screens. */
async function metrics(words: string, call: Call): Promise<Result> {
  const { things, total } = await catalog(call.environment, { q: words, limit: call.limit });
  if (!total) return { data: [], nothing: { because: "none", says: `Nothing here is called "${words}".` } };
  return { data: things.map(forAgent), more: total - things.length };
}
async function metricNamed(key: string, call: Call): Promise<Result | undefined> {
  const [one] = key.includes(":") ? (await catalog(call.environment, { keys: [key] })).things : [];
  if (!one) return undefined;
  const data = forAgent(one);
  // What the app defined says its own fields. Of a metric that something else sends, only what came with it is known.
  const isSent = one.from !== "yours" && (one.is === "gauge" || one.is === "counter" || one.is === "histogram");
  const sent = isSent ? (await metricAttributes({ ...scopeIn(call), name: one.id })).map(({ key: name }) => name) : [];
  if (!sent.length) return { data, next: "query, with this as from" };
  return { data, notes: [`Sent with: ${asNames(sent.slice(0, 12))}.`], next: "query, with this as from. Split by what it is sent with: run_tool metrics.read, with its name and by" };
}

async function telemetry(call: Call): Promise<Result> {
  const { things, total } = await catalog(call.environment, { limit: 60 });
  // Those that the code names come first in the catalog. The words of the others say little more than their names.
  const yours = things.filter(({ from }) => from === "yours");
  const mayType = mayHere(call.actor.access, "sql:run", { project: call.project, environment: call.environment });
  return {
    data: {
      ...(yours.length > 0 && { metrics: Object.fromEntries(yours.map((one) => [one.key, one.label])) }),
      query: Object.entries(signals()).map(([name, fields]) => ({ from: name, fields: Object.keys(fields).join(", ") })),
      ...(mayType && { sql: Object.keys(CONSOLE_TABLES).map((name) => ({ table: name, says: SAYS[name] })) }),
    },
    notes: [...(total > yours.length ? [`${total} names can be a from: each event, job, route, page and call has one. describe with words finds it, describe with it as table gives its fields.`] : []), ...(mayType ? [] : ["You may not write SQL here. find, open and query answer without it."])],
  };
}

async function telemetryTable(table: string, call: Call): Promise<Result> {
  const mayType = mayHere(call.actor.access, "sql:run", { project: call.project, environment: call.environment });
  const named = signals()[table];
  const stored = CONSOLE_TABLES[table];
  if (!named && !stored) refuse(`There is no table "${table}".`, suggest(table, new Set([...Object.keys(signals()), ...Object.keys(CONSOLE_TABLES)])));
  const recorded = table === "logs" || table === "events" || named ? (await logFields(scopeIn(call))).map(({ field }) => field) : undefined;
  const structure = stored && mayType ? await dbStructure({ source: "ch", table }, call.actor) : undefined;
  return {
    data: {
      ...(named && { query: { from: table, fields: Object.entries(named).map(([name, field]) => fieldOf(name, field)) } }),
      ...(structure && { sql: { table, says: SAYS[table], columns: structure.columns.map(({ name, type }) => ({ name, type })), example: Object.fromEntries(structure.columns.map((column) => [column.name, column.name === "Environment" ? call.environment : exampleOf(column)])) } }),
      ...(recorded && { recorded }),
    },
    notes: [
      ...(structure ? ["The example is invented by Vigie. It is not a row of the table."] : []),
      ...(structure?.columns.some(({ name }) => name === "Environment") && environmentSaid(call) !== call.environment ? [`Events carry ${call.environment} for ${environmentSaid(call)}. $__env stands for it in SQL.`] : []),
      ...(recorded ? ["recorded lists the fields this app sent in the period: find takes them as name=value, and SQL as LogAttributes['name']."] : []),
      ...(stored && !mayType ? ["You may not write SQL here, so its columns are not listed. find and query answer without it."] : []),
    ],
  };
}

const fieldOf = (name: string, field: FieldJson) => filled({ name, kind: field.kind, values: field.kind === "choice" ? field.values : undefined, personal: field.kind !== "secret" && field.personal ? "shown as an alias unless you may see who people are" : undefined });

/** By what the column is called, then by its type. Never read from the table: a real value could be somebody's. */
const EXAMPLES: [RegExp, unknown][] = [
  [/^ServiceName$|^Caller$/, "shop-api"], [/^Callee$|Host$/, "api.parcelo.example"], [/^CalleeKind$/, "provider"], [/^Provider$/, "Parcelo"], [/Trace_?Id$/i, "4bf92f3577b34da6a3ce929d0e0e4736"], [/Span_?Id$/i, "00f067aa0ba902b7"],
  [/^Method$/, "POST"], [/Route$/, "/orders/:id/pay"], [/^StatusClass$/, 500], [/^StatusCode$/, "Error"], [/^(Http)?Status$/, 502], [/^Outcome$/, "failed"], [/^SeverityText$/, "error"], [/^(Task)?Kind$/, "parcels.book"], [/^Body$/, "Parcelo refused the address"], [/Statement$/, "SELECT * FROM orders WHERE id = ?"], [/^Operation$/, "order.pay"], [/^MetricName$/, "process.memory.usage"], [/^MetricUnit$/, "By"],
  [/UserId$/, "usr_204"], [/AccountId$/, "acc_31"], [/e?mail/i, "ines@comptoir-lune.example"], [/phone|mobile/i, "+33 1 00 00 00 00"], [/^(first|last|full)?_?name$/i, "Inès Roche"], [/currency/i, "EUR"], [/country/i, "FR"], [/city/i, "Lyon"], [/url|link/i, "https://comptoir-lune.example"],
];

function exampleOf({ name, type, kind, enum: values }: DbColumn): unknown {
  if (values?.length) return values[0];
  const known = EXAMPLES.find(([pattern]) => pattern.test(name));
  if (known && (typeof known[1] === "number") === (kind === "number")) return known[1];
  if (type.startsWith("Map")) return { "order.id": "order_7781" };
  if (type.startsWith("Array")) return [];
  if (/Aggregate/.test(type)) return "a merged state: read it with the matching -Merge function";
  if (kind === "number") return /ms$|duration/i.test(name) ? 240 : 42;
  if (kind === "time") return /^date$/i.test(type) ? "2026-12-24" : "2026-12-24 14:02:06";
  if (kind === "bool") return true;
  if (kind === "uuid") return "3f2a9c1e-7d44-4b1a-9f0e-2c6b8d51a7e3";
  if (kind === "json") return {};
  return /id$/i.test(name) ? "order_7781" : "text";
}
