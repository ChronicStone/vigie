import { serverSecret } from "../auth/secret.ts";
import { HttpError } from "../lib/http-error.ts";
import { isWithin, readTables } from "../lib/sql-tables.ts";
import { nowReading, type Reading } from "./reading.ts";

/**
 * Who people are, for someone without the right to know: the same alias every time, `person-7f3a91c2d0`. They can still
 * count people and follow one from page to page. The swap happens where telemetry is read, so a new query has it too.
 *
 * A name typed inside a message is not recognised. Masking on arrival is the protection there.
 */
export type AboutSomeone = "person" | "account" | "hidden";
type Kind = AboutSomeone;

/** Written so that JavaScript and ClickHouse read them the same way. */
const NOT_ABOUT_SOMEONE = "^(service|server|host|process|os|telemetry|db|k8s|container|cloud|task|command|error|exception|file|code|span|route|metric|ai|messaging|rpc)[._]";
const NAMES: readonly (readonly [Kind, string])[] = [
  ["person", "(^|[._-])([Ee]nd)?[Uu]ser[._-]?([Ii][Dd])$"],
  ["account", "(^|[._-])[Aa]ccount[._-]?([Ii][Dd])$"],
  ["hidden", "(^|[._-])([Ee]-?[Mm]ail|[Pp]hone|[Mm]obile|[Aa]ddress|[Ii][Pp]|[Bb]irth[A-Za-z_]*)$|[a-z](Email|Phone|Mobile|Address|Ip|IP|BirthDate)$"],
  ["hidden", "(^|[._-])([Ff]irst|[Ll]ast|[Ff]ull|[Uu]ser|[Dd]isplay)_?[Nn]ame$|[a-z](FirstName|LastName|FullName)$|(^|[._-])([Uu]ser|[Cc]ustomer|[Cc]lient|[Cc]ontact|[Pp]erson|[Mm]ember)[._]name$|^name$"],
  // What people write to a model, and what it answers them.
  ["hidden", "^gen_ai[.](input|output)[.]messages$|^gen_ai[.]tool[.]call[.](arguments|result)$"],
];
const notAboutSomeone = new RegExp(NOT_ABOUT_SOMEONE);
const names = NAMES.map(([kind, pattern]) => [kind, new RegExp(pattern)] as const);
/** What a recorded field says about someone, if anything. */
export const kindOfField = (name: string): Kind | null => (notAboutSomeone.test(name) ? null : (names.find(([, pattern]) => pattern.test(name))?.[0] ?? null));

/** Nobody outside can redo an alias, and the same person has another one in another project. */
const keys = new Map<string, string>();
function keyOf(project: string) {
  if (!keys.has(project)) keys.set(project, sha256(`${serverSecret()}|people|${project}`));
  return keys.get(project)!;
}
const sha256 = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");
const LENGTH = 10;

type Limited = Exclude<Reading, string>;
/** The project whose people this caller sees as aliases there. Null: they see who people are. */
function hiddenIn(what: Reading, environment: string): Limited | null {
  if (typeof what === "string" || what.people === "shown" || what.people?.has(environment)) return null;
  return what;
}

/** An identity that did not come from telemetry, such as one from the application's database. */
export function identity(kind: Kind, id: string, environment: string, what = nowReading()) {
  const limited = hiddenIn(what, environment);
  return limited && id ? `${kind}-${sha256(keyOf(limited.project.id) + id).slice(0, LENGTH)}` : id;
}

/** How whoever asks now sees people in an environment, for a question. SQL reads any column, so it goes with seeing them. */
export const peopleNow = (environment: string, what = nowReading()) =>
  hiddenIn(what, environment) ? ({ people: (id: string, about: Kind = "person") => identity(about, id, environment, what), sql: false } as const) : ({ people: "shown", sql: true } as const);

/** The same for recorded fields, or anything made of them. */
export function fields<T>(value: T, environment: string, what = nowReading()): T {
  if (!hiddenIn(what, environment)) return value;
  const seen = (name: string, held: unknown): unknown => {
    if (Array.isArray(held)) return held.map((each) => seen(name, each));
    if (held && typeof held === "object") return Object.fromEntries(Object.entries(held).map(([key, each]) => [key, seen(key, each)]));
    const kind = typeof held === "string" || typeof held === "number" ? kindOfField(name) : null;
    return kind ? identity(kind, String(held), environment, what) : held;
  };
  return seen("", value) as T;
}

// ── In ClickHouse ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Every table with columns about people. "fields" is a map of recorded fields. */
const EVENT = { UserId: "person", AccountId: "account" } as const;
export const ABOUT_PEOPLE: Record<string, Record<string, "person" | "account" | "fields">> = {
  logs: { ...EVENT, LogAttributes: "fields" },
  spans: { ...EVENT, SpanAttributes: "fields" },
  events: EVENT,
  requests: EVENT,
  queries: EVENT,
  task_attempts: { AccountId: "account" },
  task_mirror: { AccountId: "account" },
  run_events: { AccountId: "account" },
  switch_changes: { UserId: "person" },
  visits: { UserId: "person" },
  metrics_gauge: { Attributes: "fields" },
  metrics_sum: { Attributes: "fields" },
  metrics_histogram: { Attributes: "fields" },
  metrics_sum_1h: { Attributes: "fields" },
  metrics_histogram_1h: { Attributes: "fields" },
};

const quote = (text: string) => `'${text.replaceAll("\\", "\\\\").replaceAll("'", "\\'")}'`;
const aliasSql = (kind: Kind, value: string, key: string) => `if(${value} = '', '', concat('${kind}-', substring(lower(hex(SHA256(concat('${key}', ${value})))), 1, ${LENGTH})))`;
const fieldsSql = (map: string, key: string) => {
  const cases = NAMES.map(([kind, pattern]) => `match(k, ${quote(pattern)}), ${aliasSql(kind, "v", key)}`).join(", ");
  return `mapApply((k, v) -> (k, multiIf(match(k, ${quote(NOT_ABOUT_SOMEONE)}), v, ${cases}, v)), ${map})`;
};

const FIELD = /\b((?:Log|Span)?Attributes)\['([^']+)'\]/g;

/** A query that hands the whole map to an outer query hands over the swapped one, and the stored one stays behind. */
const handsOver = (sql: string, map: string) => new RegExp(`(?<!\\w)${map}\\b(?!\\[)`).test(sql);

const SYSTEM = /^(system|information_schema)$/i;
const isAboutPeople = ({ name, before }: { name: string; before: readonly string[] }) => Object.hasOwn(ABOUT_PEOPLE, name) && !before.some((part) => SYSTEM.test(part));
const refuse = (why: string) => new HttpError(400, `${why}, and you see people under other names here. Ask for the right to see who they are, or write the query another way.`);

/**
 * The same query for someone who sees aliases: each table is read through a selection where people are already swapped,
 * so filters, groups and counts all work on aliases. The whole map of fields is slow to go through, so a field that is
 * asked for by name and says nothing about anyone is read as it is stored. Nothing else ever is: a query that asks for all
 * columns of a table does without, and one whose tables cannot be told is refused.
 */
export function withAliases(sql: string, what = nowReading()) {
  if (typeof what === "string" || what.people === "shown") return sql;
  if (/Stored(Log|Span)?Attributes/i.test(sql)) throw refuse("This query reads fields as they are stored");
  const { tables: written, stars } = readTables(sql);
  const takesAll = written.some((table) => isAboutPeople(table) && stars.some((star) => isWithin(star, table.frame)));
  const asStored = new Set<string>();
  const asked = takesAll ? sql : sql.replace(FIELD, (field, map: string, name: string) => {
    if (kindOfField(name) || handsOver(sql, map)) return field;
    asStored.add(map);
    return `Stored${map}['${name}']`;
  });

  const key = keyOf(what.project.id);
  const known = what.people?.size ? `Environment IN (${[...what.people].map(quote).join(", ")})` : null;
  const swapped = (table: string) => {
    const columns = Object.entries(ABOUT_PEOPLE[table]!);
    const replaced = columns.map(([column, kind]) => {
      const alias = kind === "fields" ? fieldsSql(column, key) : aliasSql(kind, column, key);
      return `${known ? `if(${known}, ${column}, ${alias})` : alias} AS ${column}`;
    });
    const stored = columns.filter(([column]) => asStored.has(column)).map(([column]) => `, ${table}.${column} AS Stored${column}`);
    return `SELECT * REPLACE (${replaced.join(", ")})${stored.join("")} FROM ${table}`;
  };
  const { tables, unclear, compared } = readTables(asked);
  const [reader] = unclear;
  if (reader) throw refuse(`This query reads from ${reader}`);
  const list = compared.find(isAboutPeople);
  if (list) throw refuse(`This query compares with all of ${list.name}`);
  if (tables.some(({ name }) => name.includes("\\"))) throw refuse("This query hides the name of a table");
  let read = "";
  let from = 0;
  for (const table of tables.filter(isAboutPeople)) {
    read += `${asked.slice(from, table.start)}(${swapped(table.name)}${table.isFinal ? " FINAL" : ""}) ${table.alias || `AS ${table.name}`}`;
    from = table.end;
  }
  return read + asked.slice(from);
}
/** Columns that ClickHouse works out itself are left out of `*` otherwise, and people's ids are some of them. */
export const ALIAS_SETTINGS = { asterisk_include_materialized_columns: 1, asterisk_include_alias_columns: 1 };
