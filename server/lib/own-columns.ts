/**
 * Fields that many pages read, each kept in a column of its own. The whole map of fields is by far the largest thing in
 * a row, and reading one field from it opens all of them. Pages go on writing `LogAttributes['task.key']`: the query is
 * turned into one on the column where it is sent. To add a field, add it here: the next start makes its column.
 */
export const OWN_COLUMNS = {
  logs: [
    "task.key", "task.attempt", "task.run", "task.waitMs", "task.retryAt", "task.causedBy", "task.integration", "task.subject.type", "task.subject.id",
    "taskOutcome.type", "taskOutcome.code", "taskOutcome.reason", "workerId", "why", "fix", "reason", "path", "error.name", "error.message",
    "action", "db.durationMs", "db.repeatedQueries", "db.repeatedStatement", "apiKey.id", "ai.feature", "ai.outcome", "emails.template", "emails.sent", "emails.failed", "emails.durationMs", "emails.error", "command.name", "user.adminRole", "userAgent.browser.name",
  ],
  spans: [
    "db.system", "db.system.name", "db.operation.name", "db.collection.name", "db.response.returned_rows", "cache.hit", "redis.command", "peer.service",
    "provider.operation", "http.request.method", "http.method", "http.target", "url.full", "code.file.path", "code.line.number", "code.function.name", "vigie.fingerprint", "vigie.module",
    "gen_ai.request.model", "gen_ai.response.model", "ai.model.id", "ai.model",
  ],
} as const;

/** Numbers, and what is as good as never the same twice. The others are words from a short list, and stored as such. */
const FREE = new Set(["task.attempt", "task.run", "db.repeatedQueries", "db.response.returned_rows", "code.line.number", "emails.sent", "emails.failed", "emails.durationMs", "task.key", "task.subject.id", "task.waitMs", "task.retryAt", "task.causedBy", "taskOutcome.reason", "why", "fix", "path", "error.message", "emails.error", "db.durationMs", "db.repeatedStatement", "http.target", "url.full"]);

export const ownColumn = (field: string) => `Field_${field.replaceAll(/\W/g, "_")}`;

export const ownColumnOf = (map: string, field: string) => `${FREE.has(field) ? "String" : "LowCardinality(String)"} MATERIALIZED ${map}['${field}']${FREE.has(field) ? " CODEC(ZSTD(1))" : ""}`;

const FIELD = /\b(Log|Span)Attributes\['([^']+)'\]/g;
const STATEMENT = /\bDbStatement (!=|=) ''/g;
const own = { Log: new Set<string>(OWN_COLUMNS.logs), Span: new Set<string>(OWN_COLUMNS.spans) };

/** An inner query that hands a whole column to an outer one, under the same name or as part of `*`, does not hand over the column made from it. */
const handedOver = (inner: string, column: string, table: string) => new RegExp(`\\b${column}\\b(?!\\[|\\s*!?=|\\s+AS\\s+(?!${column}\\b))|\\*[^()]*\\bFROM\\s+${table}\\b`, "i").test(inner);
/** A field picked at the top without a name of its own names the column of the answer. */
const UNNAMED = /(?:\bSELECT|,)\s*(?:\w+\.)?(?:Log|Span)Attributes\['[^']+'\]\s*(?=,|\bFROM\b)/i;

/** Takes the innermost brackets away until none is left. With a word before the bracket only function calls go, and the queries inside stay. */
function without(sql: string, brackets: RegExp) {
  for (let before = ""; before !== sql; ) [before, sql] = [sql, sql.replace(brackets, " ")];
  return sql;
}

const turned = new Map<string, string>();
const KEPT = 2000;
export function onOwnColumns(sql: string) {
  if (!/Attributes\['|DbStatement/.test(sql)) return sql;
  const known = turned.get(sql);
  if (known !== undefined) return known;
  if (turned.size >= KEPT) turned.clear();
  const answer = turn(sql);
  turned.set(sql, answer);
  return answer;
}

function turn(sql: string) {
  const bare = without(sql.replaceAll(/(Attributes\[)?'(?:[^'\\]|\\.)*'/g, (text, of?: string) => (of ? text : "''")), /\w\([^()]*\)/g);
  if (UNNAMED.test(without(bare, /\([^()]*\)/g).split(/\bFROM\b/i)[0]! + "FROM")) return sql;
  const nested = /\b(?:FROM|JOIN)\s*\(|\bWITH\b[^()]*\bAS\s*\(/i.test(bare);
  const stay = { Log: nested && handedOver(bare, "LogAttributes", "logs"), Span: nested && handedOver(bare, "SpanAttributes", "spans"), statement: nested && handedOver(bare, "DbStatement", "spans") };
  return sql
    .replace(FIELD, (written, of: "Log" | "Span", field: string) => (own[of].has(field) && !stay[of] ? ownColumn(field) : written))
    .replace(STATEMENT, (written, not: string) => (stay.statement ? written : `HasStatement = ${not === "=" ? 0 : 1}`));
}
