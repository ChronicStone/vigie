import { type AskJson, type BuiltIn, type FieldKind, type FilterJson, type ManifestJson, type MatchJson } from "../../sdk/json/index.ts";
import { resolve, type Scope } from "../query/vocabulary.ts";
import { isSqlJson } from "../query/match.ts";
import { milliseconds } from "../query/time.ts";
import { BAD_CALL } from "../lib/failed-call.ts";

/** Where a person finds these events: a table made for reading, and the whole one when that has not every column. */
type Table = { short?: { table: string; columns: Readonly<Record<string, string>> }; table: string; only?: string; attributes: string; columns: Readonly<Record<string, string>>; time?: string };

const EVERY = { "service.name": "ServiceName", "service.version": "ServiceVersion", "task.kind": "TaskKind", "task.id": "TaskId", "user.id": "UserId", "workspace.accountId": "AccountId" };
const LOGS = { table: "logs", attributes: "LogAttributes", columns: { ...EVERY, operation: "Operation", severity: "SeverityText", body: "Body", method: "Method", "route.pattern": "Route", outcome: "Outcome", status: "Status", duration: "DurationMs", durationMs: "DurationMs", "db.queries": "DbQueries" } };
const SPANS = { table: "spans", attributes: "SpanAttributes", columns: { ...EVERY, "server.address": "PeerHost", "http.route": "HttpRoute", "db.query.text": "DbStatement", "http.response.status_code": "HttpStatus", duration: "Duration / 1e6" } };
const TABLES: Partial<Record<BuiltIn, Table>> = {
  logs: LOGS,
  requests: { ...LOGS, only: "Kind = 'request'", short: { table: "requests", columns: { "service.name": "ServiceName", method: "Method", "route.pattern": "Route", status: "Status", duration: "DurationMs", outcome: "Outcome", "db.queries": "DbQueries", "user.id": "UserId", "workspace.accountId": "AccountId" } } },
  tasks: { ...LOGS, only: "Kind = 'task'", short: { table: "task_attempts", columns: { "task.kind": "TaskKind", "task.id": "TaskId", "task.attempt": "Attempt", duration: "DurationMs", outcome: "Outcome", "taskOutcome.code": "Code", "taskOutcome.type": "Type", "workspace.accountId": "AccountId" } } },
  calls: { ...SPANS, only: "PeerHost != '' and DbStatement = '' and SpanAttributes['db.system'] = ''", columns: { ...SPANS.columns, "vigie.call.outcome": `multiIf(${BAD_CALL}, 'failed', SpanAttributes['provider.answer'] = 'answered', 'answered', 'succeeded')` }, short: { table: "provider_calls", columns: { "vigie.call.outcome": "if(Failed, 'failed', 'succeeded')", "service.name": "ServiceName", "server.address": "Host", "http.response.status_code": "Status", duration: "DurationMs" } } },
  statements: { ...SPANS, only: "DbStatement != ''", short: { table: "queries", columns: { "service.name": "ServiceName", "db.query.text": "Statement", duration: "DurationMs", "user.id": "UserId", "workspace.accountId": "AccountId" } } },
  modelCalls: { ...SPANS, only: "AiKind = 'model'" },
  metrics: { table: "metrics_gauge", attributes: "Attributes", columns: { "service.name": "ServiceName", "metric.name": "MetricName", "metric.value": "Value" }, time: "TimeUnix" },
};
const NUMBERS = new Set<FieldKind>(["number", "money", "duration", "reading"]);
const quoted = (value: string) => `'${value.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
const UNIT = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };
export type Per = keyof typeof UNIT;
const SHORT: Readonly<Record<number, string>> = { 60_000: "toStartOfMinute", 300_000: "toStartOfFiveMinutes", 600_000: "toStartOfTenMinutes", 3_600_000: "toStartOfHour", 86_400_000: "toStartOfDay" };
const startOf = (time: string, step: number) => (SHORT[step] ? `${SHORT[step]}(${time})` : `toStartOfInterval(${time}, interval ${spoken(step)})`);

/**
 * A question as SQL that a person can read, change and run in Explore. It is not what Vigie runs, which also keeps apart
 * what was not sent. Null: it follows things through steps, or holds SQL of its own, and has no short way to be written.
 */
export function sqlOf(ask: AskJson, vocabulary: Pick<ManifestJson, "signals" | "flows">, { step, per, counter = false }: { step: number; /** So many a minute, for what adds up. */ per?: Per; /** This metric is in the table of those that add up. */ counter?: boolean }): string | null {
  const source = resolve(vocabulary, ask, "");
  const table = source.is === "events" ? TABLES[source.store as BuiltIn] : undefined;
  if (source.is !== "events" || !table || (ask.per as string | undefined)) return null;
  if (source.scopes.some(({ where }) => where.some(isSqlJson))) return null;

  const used = new Set<string>();
  /** A field that is in one of several places has no short way to be written. */
  let long = false;
  const attributeOf = (fields: Scope["fields"], name: string) => { const field = fields[name]; const attribute = name.startsWith("@") ? name.slice(1) : field!.attribute; used.add(attribute); if ((field && "or" in field && field.or) || /.@/.test(attribute)) long = true; return attribute; };
  const kindOf = (fields: Scope["fields"], name: string): FieldKind | undefined => fields[name]?.kind;
  /** Written twice: once to know which columns it needs, then from the table that has them all. */
  const write = (columns: Readonly<Record<string, string>>) => {
    const column = (fields: Scope["fields"], name: string, number = NUMBERS.has(kindOf(fields, name)!)) => {
      const attribute = attributeOf(fields, name);
      return columns[attribute] ?? (number ? `toFloat64OrNull(${table.attributes}[${quoted(attribute)}])` : `${table.attributes}[${quoted(attribute)}]`);
    };
    const filter = (fields: Scope["fields"], where: FilterJson) => Object.entries(where).map(([name, match]) => compared(column(fields, name), match));
    const value = () => {
      const { measure } = ask;
      if (measure === "count") return "count()";
      const [how, what] = Object.entries(measure)[0] as [string, string | FilterJson];
      if (typeof what !== "string") return `100 * countIf(${filter(source.fields, what).join(" and ")}) / count()`;
      const read = column(source.fields, what, how !== "uniq");
      if (how === "uniq") return `uniqExact(${read})`;
      return /^p\d\d$/.test(how) ? `quantileTDigest(0.${how.slice(1).replace(/0$/, "")})(${read})` : `${how}(${read})`;
    };
    const parts = (ask.by ?? []).map((name) => column(source.fields, name, false));
    const conditions = source.scopes.flatMap(({ fields, where }) => where.flatMap((item) => filter(fields, item as FilterJson)));
    return { parts, conditions, value: value() };
  };

  write({});
  // Vigie works these out: the first two from what the same agent did next, the others from any of the names a client sends.
  if (long || used.has("vigie.ai.outcome") || used.has("vigie.ai.reason") || used.has("vigie.call.provider") || used.has("vigie.call.operation") || used.has("vigie.call.method")) return null;
  const short = table.short && [...used].every((attribute) => Object.hasOwn(table.short!.columns, attribute)) ? table.short : undefined;
  const { parts, conditions, value } = write(short?.columns ?? table.columns);
  const time = table.time ?? "Timestamp";
  const many = per ? step / UNIT[per] : 1;
  const names = parts.length ? ["at", "series"] : ["at"];
  return [
    `select\n  ${startOf(time, step)} as at,`,
    ...(parts.length ? [`  ${parts.length > 1 ? `concat(${parts.join(", ' ', ")})` : parts[0]} as series,`] : []),
    `  ${many === 1 ? value : `${value} ${many > 1 ? "/" : "*"} ${Number((many > 1 ? many : 1 / many).toFixed(3))}`} as value`,
    `from ${short?.table ?? (counter ? "metrics_sum" : table.table)}`,
    `where $__timeFilter(${time})`,
    `  and Environment = $__env`,
    ...(short || !table.only ? [] : [`  and ${table.only}`]),
    ...conditions.map((condition) => `  and ${condition}`),
    `group by ${names.join(", ")}`,
    "order by at",
  ].join("\n");
}

const spoken = (step: number) => {
  const [unit, length] = step % 86_400_000 === 0 ? ["day", 86_400_000] : step % 3_600_000 === 0 ? ["hour", 3_600_000] : step % 60_000 === 0 ? ["minute", 60_000] : ["second", 1000];
  return `${step / (length as number)} ${unit}`;
};

const SIGNS = { above: ">", atLeast: ">=", below: "<", atMost: "<=" };
function compared(column: string, match: MatchJson): string {
  const text = (value: unknown) => (typeof value === "string" ? quoted(value) : String(value));
  if (typeof match !== "object") return `${column} = ${text(match)}`;
  if (Array.isArray(match)) return `${column} in (${match.map(text).join(", ")})`;
  if ("missing" in match) return `${column} ${match.missing ? "=" : "!="} ''`;
  if ("startsWith" in match) return `startsWith(${column}, ${quoted(match.startsWith)})`;
  if ("contains" in match) return `position(${column}, ${quoted(match.contains)}) > 0`;
  if ("not" in match) return Array.isArray(match.not) ? `${column} not in (${match.not.map(text).join(", ")})` : `${column} != ${text(match.not)}`;
  return Object.entries(match).map(([side, limit]) => `${column} ${SIGNS[side as "above"]} ${typeof limit === "string" ? milliseconds(limit as "1s") : limit}`).join(" and ");
}
