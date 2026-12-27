import { ownNames } from "../lib/own-names.ts";
import { query, queryWithStats } from "../lib/clickhouse.ts";
import { readOnly, readTyped, isMadeOfSecrets, isSecretColumn, withoutSecrets } from "../lib/appdb.ts";
import { roleReach, tooMuch } from "../lib/app-role.ts";
import { CONSOLE_TABLES, checkConsoleSql } from "./metrics.ts";
import type { Json } from "../../sdk/v1.ts";
import { can } from "../access/can.ts";
import { type Doer } from "../access/types.ts";
import { TELEMETRY_TABLES } from "../state/telemetry-tables.ts";
import { HttpError } from "./http.ts";
import { audit, type Comer, type Target } from "../state/audit.ts";
import { admit, APPLICATION, onApplication, typingSql } from "./place.ts";

const IDENT = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
const quote = (name: string) => {
  if (!IDENT.test(name)) throw new HttpError(400, `Bad name: ${name}`);
  return `"${name}"`;
};

const OPS: Record<string, (column: string, index: number, cast: string) => string> = ownNames({
  eq: (c, i, t) => `${c} = $${i}::${t}`,
  neq: (c, i, t) => `${c} IS DISTINCT FROM $${i}::${t}`,
  contains: (c, i) => `${c}::text ILIKE '%' || $${i} || '%'`,
  not_contains: (c, i) => `${c}::text NOT ILIKE '%' || $${i} || '%'`,
  starts: (c, i) => `${c}::text ILIKE $${i} || '%'`,
  ends: (c, i) => `${c}::text ILIKE '%' || $${i}`,
  gt: (c, i, t) => `${c} > $${i}::${t}`,
  gte: (c, i, t) => `${c} >= $${i}::${t}`,
  lt: (c, i, t) => `${c} < $${i}::${t}`,
  lte: (c, i, t) => `${c} <= $${i}::${t}`,
  json_contains: (c, i) => `${c}::jsonb @> $${i}::jsonb`,
  json_has: (c, i) => `${c}::jsonb ? $${i}`,
});
const NO_VALUE: Record<string, (c: string) => string> = ownNames({
  null: (c) => `${c} IS NULL`,
  not_null: (c) => `${c} IS NOT NULL`,
  true: (c) => `${c} IS TRUE`,
  false: (c) => `${c} IS FALSE`,
  empty: (c) => `(${c} IS NULL OR ${c}::text = '')`,
  not_empty: (c) => `(${c} IS NOT NULL AND ${c}::text <> '')`,
});

async function pgStructure(table: string): Promise<{ columns: DbColumn[]; indexes: { name: string; columns: string; note: string }[] }> {
  const columns = await readOnly<{ name: string; type: string; nullable: boolean; typtype: string; default: string | null; enum: string[] | null; made: string | null; readable: boolean }>(
    `SELECT a.attname AS name, CASE WHEN to_jsonb(a) ->> 'attgenerated' <> '' THEN pg_get_expr(d.adbin, d.adrelid) END AS made, has_column_privilege(c.oid, a.attnum, 'SELECT') AS readable, format_type(a.atttypid, a.atttypmod) AS type, NOT a.attnotnull AS nullable, t.typtype AS typtype, pg_get_expr(d.adbin, d.adrelid) AS default,
       (SELECT array_agg(e.enumlabel ORDER BY e.enumsortorder) FROM pg_enum e WHERE e.enumtypid = a.atttypid) AS enum
     FROM pg_attribute a JOIN pg_class c ON c.oid = a.attrelid JOIN pg_namespace n ON n.oid = c.relnamespace JOIN pg_type t ON t.oid = a.atttypid
     LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
     WHERE c.relname = $1 AND n.nspname = 'public' AND a.attnum > 0 AND NOT a.attisdropped ORDER BY a.attnum`,
    [table],
    5000,
  );
  if (!columns.length) throw new HttpError(404, `No table called ${table}.`);
  // Credentials are never listed, selected, searched or filtered on, whatever the role is allowed to read.
  const visible = columns.filter((c) => c.readable && !isSecretColumn(table, c.name) && !isMadeOfSecrets(c.made));
  if (!visible.length) throw new HttpError(403, `Vigie's role may read no column of ${table}. After a migration, run deploy/app-readonly.sql again.`);
  const fks = await readOnly<{ col: string; ref: string; ref_col: string }>(
    `SELECT a.attname AS col, cf.relname AS ref, af.attname AS ref_col FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class cf ON cf.oid = k.confrelid
     JOIN LATERAL unnest(k.conkey, k.confkey) AS u(a, f) ON true JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.a JOIN pg_attribute af ON af.attrelid = k.confrelid AND af.attnum = u.f
     WHERE k.contype = 'f' AND c.relname = $1`,
    [table],
    5000,
  );
  const indexes = await readOnly<{ name: string; def: string }>(`SELECT indexname AS name, indexdef AS def FROM pg_indexes WHERE schemaname = 'public' AND tablename = $1 ORDER BY indexname`, [table], 5000);
  const pk = await readOnly<{ name: string }>(`SELECT a.attname AS name FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = (SELECT oid FROM pg_class WHERE relname = $1 AND relnamespace = 'public'::regnamespace) AND i.indisprimary`, [table], 5000);
  const fk = new Map(fks.map((f) => [f.col, { table: f.ref, column: f.ref_col }]));
  return {
    columns: visible.map((c) => ({ name: c.name, type: c.type, nullable: c.nullable, default: c.default, enum: c.enum ?? null, references: fk.get(c.name) ?? null, kind: kindOf(c.type, c.typtype), primary: pk.some((p) => p.name === c.name) })),
    indexes: indexes.map((i) => ({ name: i.name, columns: i.def.match(/\(([^)]*)\)/)?.[1] ?? "", note: [/UNIQUE/.test(i.def) ? "unique" : "", / WHERE /.test(i.def) ? `partial, ${i.def.split(" WHERE ")[1]}` : ""].filter(Boolean).join(", ") })),
  };
}

function kindOf(type: string, typtype?: string) {
  if (typtype === "e") return "enum";
  if (/json/.test(type)) return "json";
  if (/bool/.test(type)) return "bool";
  if (/int|numeric|real|double|decimal/.test(type)) return "number";
  if (/time|date/.test(type)) return "time";
  if (/uuid/.test(type)) return "uuid";
  return "text";
}

const castOf = (type: string) => (/^[\w\s".,()[\]]+$/.test(type) ? type : "text");

export type DbSource = "pg" | "ch";
export type DbColumn = { name: string; type: string; nullable: boolean; default?: string | null; enum: string[] | null; references: { table: string; column: string } | null; kind: string; primary: boolean };
export type DbFilter = { column: string; op: string; value?: string };

/** Reading the application's rows is written down too: they are about its customers. */
const recordRead = (by: Comer, action: string, target: Target) => audit(by, action, { target, permission: target.type === "table" ? "app-data:read" : "app-data:sql", at: APPLICATION });

/** The application's rows need a right of their own. Telemetry only needs the right to read, until someone writes SQL. */
function mayOpen(by: Doer, source: DbSource, how: "read" | "sql") {
  if (source !== "ch") onApplication(by, how === "sql" ? "app-data:sql" : "app-data:read");
  else if (how === "sql") admit(by, "sql:run", undefined);
}

const byName = (rows: { name: string; n: number }[]) => new Map(rows.map(({ name, n }) => [name, Number(n)]));
/** Counted row by row and not from the table's own statistics, so everyone counts only what they may read. */
const telemetryRows = async () => byName(await query(TELEMETRY_TABLES.map((name) => `SELECT '${name}' AS name, count() AS n FROM ${name}`).join(" UNION ALL ")));
/** Size on disk is about the whole server: ClickHouse does not know it per project. */
const telemetryBytes = async () => byName(await query("SELECT table AS name, sum(bytes_on_disk) AS n FROM system.parts WHERE active AND database = currentDatabase() GROUP BY table"));

export async function dbTables(input: { source: DbSource }, by: Doer): Promise<{ name: string; rows: number; bytes: number }[]> {
  mayOpen(by, input.source, "read");
  if (input.source === "ch") {
    const [rows, bytes] = await Promise.all([telemetryRows(), can(by.access, "system:read") ? telemetryBytes() : new Map<string, number>()]);
    return Object.keys(CONSOLE_TABLES).map((name) => ({ name, rows: rows.get(name) ?? 0, bytes: bytes.get(name) ?? 0 }));
  }
  // reltuples is an estimate: counting a large table on every open would be the slowest query of the session.
  return readOnly<{ name: string; rows: number; bytes: number }>(
    `SELECT c.relname AS name, GREATEST(c.reltuples, s.n_live_tup, 0)::bigint AS rows, pg_total_relation_size(c.oid) AS bytes FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_stat_user_tables s ON s.relid = c.oid WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm') ORDER BY c.relname`,
    [],
    3000,
  );
}

export async function dbStructure(input: { source: DbSource; table: string }, by: Doer): Promise<{ columns: DbColumn[]; indexes: { name: string; columns: string; note: string }[] }> {
  mayOpen(by, input.source, "read");
  const { table } = input;
  if (input.source === "ch") {
    if (!CONSOLE_TABLES[table]) throw new HttpError(404, `No table called ${table}.`);
    const columns = await query<{ name: string; type: string; primary: number }>("SELECT name, type, is_in_sorting_key AS primary FROM system.columns WHERE database = currentDatabase() AND table = {table:String} AND name IN {cols:Array(String)}", { params: { table, cols: CONSOLE_TABLES[table]! } });
    return { columns: columns.map((c) => ({ name: c.name, type: c.type, nullable: false, references: null, enum: null, kind: /Int|Float/.test(c.type) ? "number" : /Date/.test(c.type) ? "time" : /Map|Array|Aggregate/.test(c.type) ? "json" : "text", primary: Boolean(c.primary) })), indexes: [] };
  }
  return pgStructure(table);
}

/** What points at this table: every foreign key elsewhere that references it. */
export async function dbLinks(input: { source: DbSource; table: string }, by: Doer): Promise<{ table: string; column: string; to: string }[]> {
  mayOpen(by, input.source, "read");
  if (input.source === "ch") return [];
  return readOnly<{ table: string; column: string; to: string }>(
    `SELECT c.relname AS "table", a.attname AS "column", af.attname AS "to" FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid JOIN pg_class cf ON cf.oid = k.confrelid
     JOIN LATERAL unnest(k.conkey, k.confkey) AS u(a, f) ON true JOIN pg_attribute a ON a.attrelid = k.conrelid AND a.attnum = u.a JOIN pg_attribute af ON af.attrelid = k.confrelid AND af.attnum = u.f
     WHERE k.contype = 'f' AND cf.relname = $1 ORDER BY 1, 2`,
    [input.table],
    5000,
  );
}

export async function dbRows(input: { source: DbSource; table: string; filters?: DbFilter[]; limit?: number; offset?: number; search?: string; sort?: string; desc?: boolean }, by: Comer): Promise<{ rows: Record<string, Json>[]; sql: string; count: number | null; elapsed: number }> {
  mayOpen(by, input.source, "read");
  const table = input.table;
  const limit = Math.min(Number(input.limit) || 100, 500);
  const offset = Math.max(Number(input.offset) || 0, 0);
  if (input.source === "ch") {
    if (!CONSOLE_TABLES[table]) throw new HttpError(400, `Unknown table ${table}.`);
    const columns = CONSOLE_TABLES[table]!.filter((c) => !["Quantiles"].includes(c));
    const time = columns.find((c) => /^(Timestamp|TimeUnix|Minute|Bucket|Day)$/.test(c));
    const parts: string[] = [];
    const params: Record<string, any> = {};
    (input.filters ?? []).forEach((f, index) => {
      if (!columns.includes(f.column)) throw new HttpError(400, `Unknown column ${f.column}.`);
      params[`f${index}`] = String(f.value ?? "");
      if (f.op === "eq") parts.push(`toString(${f.column}) = {f${index}:String}`);
      else if (f.op === "neq") parts.push(`toString(${f.column}) != {f${index}:String}`);
      else if (f.op === "contains") parts.push(`positionCaseInsensitive(toString(${f.column}), {f${index}:String}) > 0`);
      else if (f.op === "gt") parts.push(`toFloat64OrZero(toString(${f.column})) > toFloat64OrZero({f${index}:String})`);
      else if (f.op === "lt") parts.push(`toFloat64OrZero(toString(${f.column})) < toFloat64OrZero({f${index}:String})`);
      else throw new HttpError(400, `Operator ${f.op} is not available on telemetry tables.`);
    });
    const sql = `SELECT ${columns.join(", ")} FROM ${table}${parts.length ? ` WHERE ${parts.join(" AND ")}` : ""}${time ? ` ORDER BY ${time} DESC` : ""} LIMIT ${limit} OFFSET ${offset}`;
    const result = await queryWithStats<Record<string, Json>>(sql, { params, timeout: 15, maxRows: limit, aliases: true });
    return { rows: result.data, sql, count: null, elapsed: Math.round(result.statistics.elapsed * 1000) };
  }
  const { columns } = await pgStructure(table);
  recordRead(by, "Read application rows", { type: "table", id: table, name: table });
  const byName = new Map(columns.map((c) => [c.name, c]));
  const params: unknown[] = [];
  const parts: string[] = [];
  for (const filter of input.filters ?? []) {
    const column = byName.get(filter.column);
    if (!column) throw new HttpError(400, `Unknown column ${filter.column}.`);
    const name = quote(column.name);
    if (NO_VALUE[filter.op]) {
      parts.push(NO_VALUE[filter.op]!(name));
      continue;
    }
    if (filter.op === "in" || filter.op === "not_in") {
      params.push(String(filter.value ?? "").split(",").map((v) => v.trim()));
      parts.push(`${name}::text ${filter.op === "in" ? "= ANY" : "<> ALL"}($${params.length}::text[])`);
      continue;
    }
    if (filter.op === "between") {
      const [a, b] = String(filter.value ?? "").split(",").map((v) => v.trim());
      params.push(a, b);
      parts.push(`${name} BETWEEN $${params.length - 1}::${castOf(column.type)} AND $${params.length}::${castOf(column.type)}`);
      continue;
    }
    const op = OPS[filter.op];
    if (!op) throw new HttpError(400, `Unknown operator ${filter.op}.`);
    // Values travel as text and Postgres casts them to the column's type, so a bad value is a clear error, never an injection.
    params.push(String(filter.value ?? ""));
    parts.push(op(name, params.length, castOf(column.type)));
  }
  if (input.search) {
    params.push(String(input.search));
    parts.push(`(${columns.filter((c) => c.kind !== "json").map((c) => `${quote(c.name)}::text ILIKE '%' || $${params.length} || '%'`).join(" OR ")})`);
  }
  // The newest first: a key that counts up says it, and is an index to read by.
  const key = columns.filter((c) => c.primary);
  const order = byName.get(input.sort ?? "") ?? (key.length === 1 && key[0]!.kind === "number" ? key[0] : undefined) ?? columns.find((c) => /^(created|inserted)_?at$/i.test(c.name)) ?? columns.find((c) => c.kind === "time") ?? key[0];
  const list = columns.map((c) => quote(c.name)).join(", ");
  const sql = `SELECT ${list} FROM ${quote(table)}${parts.length ? ` WHERE ${parts.join(" AND ")}` : ""}${order ? ` ORDER BY ${quote(order.name)} ${input.desc === false ? "ASC" : "DESC"}${order.nullable ? " NULLS LAST" : ""}` : ""} LIMIT ${limit} OFFSET ${offset}`;
  const started = performance.now();
  const rows = await readOnly<Record<string, Json>>(sql, params, 15_000);
  for (const { name, kind } of columns) if (kind === "json") for (const row of rows) row[name] = withoutSecrets(row[name]) as Json;
  let count: number | null = null;
  try {
    const [row] = await readOnly<{ n: string }>(`SELECT count(*)::bigint AS n FROM ${quote(table)}${parts.length ? ` WHERE ${parts.join(" AND ")}` : ""}`, params, 3000);
    count = Number(row!.n);
  } catch {}
  return { rows, sql, count, elapsed: Math.round(performance.now() - started) };
}

export async function dbSql(input: { source: DbSource; sql: string }, by: Comer): Promise<{ rows: Record<string, Json>[]; columns: string[]; elapsed: number }> {
  mayOpen(by, input.source, "sql");
  const sql = input.sql.trim().replace(/;\s*$/, "");
  if (!sql) throw new HttpError(400, "Write a query first.");
  const started = performance.now();
  if (input.source === "ch") {
    const clean = checkConsoleSql(sql);
    const result = await typingSql(by, () => queryWithStats<Record<string, Json>>(clean, { timeout: 30, maxRows: 5000 }));
    return { rows: result.data, columns: result.meta.map((m) => m.name), elapsed: Math.round(result.statistics.elapsed * 1000) };
  }
  const why = tooMuch(await roleReach());
  if (why) throw new HttpError(403, `SQL is off: ${why}. Give Vigie the role that deploy/app-readonly.sql makes, and do what its warnings say.`);
  recordRead(by, "Ran SQL on the application's database", { type: "query", name: sql.slice(0, 1000) });
  const rows = await readTyped<Record<string, Json>>(sql, 5000);
  return { rows, columns: rows[0] ? Object.keys(rows[0]) : [], elapsed: Math.round(performance.now() - started) };
}
