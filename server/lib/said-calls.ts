/**
 * What a call to a store is called, from the text the app sent. The store cuts the same names itself, over millions of
 * calls, so each rule is written once, in a grammar that both read.
 */
import { ownNames } from "./own-names.ts";

/** One name, with or without the quotes of Postgres, MySQL and SQL Server. */
const NAME = '["`[]?[\\w$]+["`\\]]?';
/** `products` of `INSERT INTO "shop"."products"("slug")`: what a statement is about. A bracket may stand right behind it. */
const TABLE = `\\b(?:from|into|update|join)\\s+(?:(?:only|ignore)\\s+)?(?:${NAME}\\s*\\.\\s*)*["\`[]?([\\w$]+)`;
const ABOUT = new RegExp(TABLE, "i");
export const tableOf = (statement: string) => ABOUT.exec(statement)?.[1] ?? "";

/** What a `with` is for comes after all that it names, however deep that goes: a word inside of its brackets or its quotes is not it. */
const WORDS = /'(?:[^']|'')*'|"[^"]*"|[()]|\b(?:select|insert|update|delete|merge)\b/gi;
function afterWith(statement: string) {
  let depth = 0;
  for (const { 0: word, index } of statement.matchAll(WORDS)) {
    if (word === "(") depth++;
    else if (word === ")") depth--;
    else if (!depth && /^\w/.test(word)) return statement.slice(index);
  }
  return statement;
}
/** `SELECT` and `products`: the verb of a statement, and what it is about. One that writes is about what it writes in, and one that reads by names of its own about what those read. */
export function doesOf(statement: string) {
  const isWith = /^\s*with\b/i.test(statement);
  const does = isWith ? afterWith(statement) : statement;
  const verb = /^\s*(\w+)/.exec(does)?.[1]?.toUpperCase() ?? "";
  return { verb, table: tableOf(verb === "SELECT" ? statement : does) };
}

/** `insert into shop.products`, for a list: its columns say little, and push the rest out of sight. */
const INSERTS = new RegExp(`^(insert (?:ignore )?into )(${NAME}(?:\\.${NAME})*)(?=[\\s(]|$).*$`, "is");
export const shortInsert = (statement: string) => statement.replace(INSERTS, (_, verb: string, name: string) => verb + name.replace(/["`[\]]/g, ""));

/** Each in turn, on what the one before left. A script and its hash say nothing, and what follows the key is what was written there. */
const CACHE: readonly (readonly [from: string, to: string])[] = [
  ["^\\s*(eval(?:_ro)?)\\s.*$", "\\1"],
  ["^\\s*(evalsha(?:_ro)?)\\s+\\S+(?:\\s+(?:0|\\?|\\[).*|\\s+\\d+(?:\\s+\\[.*)?)?$", "\\1"],
  ["^\\s*((?:evalsha(?:_ro)?|fcall(?:_ro)?))\\s+\\S+\\s+\\d+\\s+(\\S+).*$", "\\1 \\2"],
  ["^\\s*(xread(?:group)?)\\s.*\\sstreams\\s+(\\S+).*$", "\\1 \\2"],
  ["^\\s*(\\S+)\\s+(\\S+).*$", "\\1 \\2"],
];
const RULES = CACHE.map(([from, to]) => [new RegExp(from, "is"), to.replaceAll("\\", "$")] as const);
/** `evalsha bull:receipts:wait` of `evalsha 8f2c… 9 bull:receipts:wait bull:receipts:active …`: the command and its key. The details have the whole. */
export const cacheCallOf = (command: string) => RULES.reduce((said, [from, to]) => said.replace(from, to), command);

const quoted = (text: string) => `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
/** The same two, for a question to the store. */
export const TABLE_OF = (column: string) => `extract(${column}, ${quoted(`(?i)${TABLE}`)})`;
export const CACHE_CALL_OF = (column: string) => CACHE.reduce((said, [from, to]) => `replaceRegexpOne(${said}, ${quoted(`(?is)${from}`)}, ${quoted(to)})`, column);

/** What an engine is called: `postgresql` is Postgres. */
const ENGINES: Record<string, string> = ownNames({ postgresql: "Postgres", postgres: "Postgres", mysql: "MySQL", mariadb: "MariaDB", sqlite: "SQLite", mssql: "SQL Server", "microsoft.sql_server": "SQL Server", mongodb: "MongoDB", clickhouse: "ClickHouse", cockroachdb: "CockroachDB", redis: "Redis", valkey: "Valkey", memcached: "Memcached", dragonfly: "Dragonfly" });
export const engineName = (system: string) => ENGINES[system] ?? system;

/** Of a call to a provider. */
export const EXT_METHOD = "if(SpanAttributes['http.request.method'] != '', SpanAttributes['http.request.method'], SpanAttributes['http.method'])";
const foldPath = (path: string) => `replaceRegexpAll(replaceRegexpAll(splitByChar('?', ${path})[1], '[0-9a-fA-F][0-9a-fA-F-]{15,}', ':id'), '/[0-9]{2,}', '/:id')`;
/**
 * What a call did, in the best words the span carries. Our own providers name the operation.
 * AWS SDK spans carry older http.* keys: S3 becomes GetObject and so on, SES keeps its path with ids folded.
 */
export const EXT_OP = `multiIf(SpanAttributes['provider.operation'] != '', SpanAttributes['provider.operation'], extractURLParameter(SpanAttributes['http.target'], 'x-id') != '', extractURLParameter(SpanAttributes['http.target'], 'x-id'), PeerHost LIKE '%.s3.%', transform(${EXT_METHOD}, ['GET', 'HEAD', 'PUT', 'DELETE', 'POST'], ['GetObject', 'HeadObject', 'PutObject', 'DeleteObject', 'PostObject'], SpanName), SpanAttributes['url.full'] != '', ${foldPath("path(SpanAttributes['url.full'])")}, SpanAttributes['http.target'] != '', ${foldPath("SpanAttributes['http.target']")}, SpanName)`;
