import { appDb, isMadeOfSecrets, isSecretColumn, readOnly } from "./appdb.ts";

/**
 * What the role that Vigie was given can do. The one of deploy/app-readonly.sql reads some columns and nothing more. With
 * any other, only Vigie's own care stands between somebody who types SQL and the database, so typing is off.
 */
export type RoleReach = {
  role: string;
  /** What it is, such as a superuser, that no list of columns limits. */
  powers: string[];
  /** Tables it may write in. */
  writes: string[];
  /** Columns that hold a credential, in any schema. */
  secrets: string[];
  /** What everyone who connects may use: worth a look, and no reason to refuse. */
  loose: string[];
};

/** They read or run anything on the server of the database, or see what others ask it. */
const POWERS = ["pg_read_all_data", "pg_write_all_data", "pg_read_server_files", "pg_write_server_files", "pg_execute_server_program", "pg_read_all_stats", "pg_monitor", "pg_signal_backend", "pg_maintain"];

/** Tables, views and foreign tables of the app: neither of Postgres itself, nor of an extension. */
const RELATIONS = `FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm', 'f') AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND has_schema_privilege(n.oid, 'USAGE')
    AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')`;

export async function roleReach(): Promise<RoleReach> {
  const [[me], powers, writes, columns, functions, settings] = await Promise.all([
    readOnly<{ role: string; superuser: boolean; replication: boolean }>("SELECT rolname AS role, rolsuper AS superuser, rolreplication AS replication FROM pg_roles WHERE rolname = current_user", [], 5000),
    readOnly<{ name: string }>("SELECT rolname AS name FROM pg_roles WHERE rolname = ANY(string_to_array($1, ',')) AND pg_has_role(oid, 'MEMBER') ORDER BY 1", [POWERS.join()], 5000),
    readOnly<{ name: string }>(`SELECT n.nspname || '.' || c.relname AS name ${RELATIONS} AND (has_table_privilege(c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE') OR has_any_column_privilege(c.oid, 'INSERT, UPDATE')) ORDER BY 1`, [], 5000),
    readOnly<{ schema: string; table: string; column: string; made: string | null }>(`SELECT c.schema, c.relname AS table, a.attname AS column, CASE WHEN to_jsonb(a) ->> 'attgenerated' <> '' THEN pg_get_expr(d.adbin, d.adrelid) END AS made
      FROM (SELECT c.oid, c.relname, n.nspname AS schema ${RELATIONS}) c JOIN pg_attribute a ON a.attrelid = c.oid LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
      WHERE a.attnum > 0 AND NOT a.attisdropped AND has_column_privilege(c.oid, a.attnum, 'SELECT') ORDER BY 1, 2, a.attnum`, [], 5000),
    readOnly<{ name: string }>(`SELECT n.nspname || '.' || p.proname AS name FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.prosecdef AND p.prorettype NOT IN ('trigger'::regtype, 'event_trigger'::regtype) AND n.nspname !~ '^pg_' AND n.nspname <> 'information_schema' AND has_schema_privilege(n.oid, 'USAGE') AND has_function_privilege(p.oid, 'EXECUTE')
        AND NOT EXISTS (SELECT FROM pg_depend d WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e') ORDER BY 1`, [], 5000),
    readOnly<{ name: string }>("SELECT DISTINCT split_part(one, '=', 1) AS name FROM pg_db_role_setting, unnest(setconfig) AS one WHERE split_part(one, '=', 1) LIKE '%.%' ORDER BY 1", [], 5000),
  ]);
  return {
    role: me!.role,
    powers: me!.superuser ? ["is a superuser"] : [...(me!.replication ? ["may copy the whole server"] : []), ...powers.map(({ name }) => `belongs to ${name}`)],
    writes: writes.map(({ name }) => shortName(name)),
    secrets: columns.filter(({ table, column, made }) => isSecretColumn(table, column) || isMadeOfSecrets(made)).map(({ schema, table, column }) => shortName(`${schema}.${table}.${column}`)),
    loose: [...functions.map(({ name }) => `the function ${shortName(name)}, which runs as its owner`), ...settings.filter(({ name }) => isSecretColumn("", name)).map(({ name }) => `the setting ${name}`)],
  };
}
const shortName = (name: string) => name.replace(/^public\./, "");

const some = (names: readonly string[], what: string) => `${names.slice(0, 3).join(", ")}${names.length > 3 ? ` and ${names.length - 3} more${what}` : ""}`;
/** Why nobody types SQL with this role, in one sentence. Undefined: it can do no harm. */
export function tooMuch({ role, powers, writes, secrets }: RoleReach): string | undefined {
  if (powers.length) return `the role ${role} ${powers.join(" and ")}`;
  if (secrets.length) return `this role can read ${some(secrets, " credentials")}`;
  if (writes.length) return `this role can write in ${some(writes, "")}`;
  return undefined;
}

/** For whoever starts the server: what stands open, one line each. Nothing without a database, or when it does not answer. */
export async function roleWarnings(): Promise<string[]> {
  if (!appDb()) return [];
  const reach = await roleReach().catch(() => null);
  if (!reach) return [];
  const why = tooMuch(reach);
  return [
    ...(why ? [`VIGIE_APP_DATABASE_URL gives Vigie more than it needs: ${why}. SQL on this database is off. Give Vigie the role that deploy/app-readonly.sql makes, above all before people reach Vigie from the internet.`] : []),
    ...(!reach.powers.length && reach.loose.length ? [`Everyone who connects to your application's database may use ${some(reach.loose, "")}. If that gives a secret away, take it back from PUBLIC.`] : []),
  ];
}
