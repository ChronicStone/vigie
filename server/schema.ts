import { TOOK } from "./lib/took.ts";
import { config } from "./config.ts";
import { ClickHouseError, exec, onTheDisk, query, whenFree } from "./lib/clickhouse.ts";
import { onOwnColumns } from "./lib/own-columns.ts";
import { lacking, type Known } from "./state/own-columns.ts";
import { withoutValues } from "./lib/store-problem.ts";
import { COPIED, TELEMETRY_MIGRATIONS } from "./state/migrations/telemetry.ts";
import { BAD_CALL } from "./lib/failed-call.ts";

const DB = config.clickhouse.database;
/** A store that starts with Vigie is still busy with its own tables. Vigie waits for it as long as `exec` does. */
const ask = <T>(sql: string) => whenFree(() => query<T>(sql), 12);

/** The names people and agents query, so a query reads like the product and survives a column rename underneath. Written again at each start. */
const VIEWS = [
  `CREATE OR REPLACE VIEW events AS SELECT Timestamp, EventId, TraceId, ServiceName, Environment, Project, ServiceVersion, Kind, Body, BodyTemplate, Operation, Outcome, Status, Method, Route, DurationMs, TaskKind, TaskId, UserId, AccountId, Fingerprint, LogAttributes AS Fields, Kinds, Counted FROM logs`,
  `CREATE OR REPLACE VIEW requests AS SELECT Timestamp, TraceId, ServiceName, Environment, Project, Method, Route, Status, DurationMs, Outcome, DbQueries, UserId, AccountId FROM logs WHERE Kind = 'request'`,
  `CREATE OR REPLACE VIEW task_attempts AS SELECT Timestamp, TaskId, TaskKind, LogAttributes['task.key'] AS Key, toUInt32OrZero(LogAttributes['task.attempt']) AS Attempt, toUInt32OrZero(LogAttributes['task.run']) AS Run, Outcome, LogAttributes['taskOutcome.type'] AS Type, LogAttributes['taskOutcome.code'] AS Code, LogAttributes['workerId'] AS Worker, ${TOOK} AS DurationMs, LogAttributes['task.subject.type'] AS SubjectType, LogAttributes['task.subject.id'] AS SubjectId, LogAttributes['task.causedBy'] AS CausedBy, TraceId, Environment, Project, AccountId FROM logs WHERE Kind = 'task'`,
  `CREATE OR REPLACE VIEW queries AS SELECT Timestamp, TraceId, ServiceName, Environment, Project, DbStatement AS Statement, toString(DbStatementHash) AS Hash, Duration / 1000000 AS DurationMs, StatusCode, TaskKind, TaskId, UserId, AccountId FROM spans WHERE DbStatement != ''`,
  `CREATE OR REPLACE VIEW provider_calls AS SELECT Timestamp, TraceId, ServiceName, Environment, Project, if(SpanAttributes['peer.service'] != '', SpanAttributes['peer.service'], toString(PeerHost)) AS Provider, SpanAttributes['provider.operation'] AS Operation, toString(PeerHost) AS Host, HttpStatus AS Status, Duration / 1000000 AS DurationMs, ${BAD_CALL} AS Failed, TaskKind, TaskId FROM spans WHERE PeerHost != '' AND DbStatement = '' AND SpanAttributes['db.system'] = ''`,
];

export async function migrate() {
  await exec(`CREATE DATABASE IF NOT EXISTS ${DB}`, { withDatabase: false });
  await exec("CREATE TABLE IF NOT EXISTS migration (Id UInt32, Name String, At DateTime DEFAULT now()) ENGINE = MergeTree ORDER BY Id");
  const [{ version } = { version: 0 }] = await ask<{ version: number }>("SELECT max(Id) AS version FROM migration");
  if (version > TELEMETRY_MIGRATIONS.length) throw new Error(`The ClickHouse database ${DB} was written by a newer Vigie. Start that version.`);
  if (version < TELEMETRY_MIGRATIONS.length) await endHalfRenames();
  const expiries = version < TELEMETRY_MIGRATIONS.length ? await expiriesNow() : {};
  for (const [index, { name, statements }] of TELEMETRY_MIGRATIONS.entries()) {
    if (index < version) continue;
    try {
      for (const statement of statements({ mainEnvironment: config.mainEnvironment, expiries })) await exec(statement);
    } catch (error) {
      // A page would say that the store is busy. Whoever starts a server needs what the store itself said.
      if (error instanceof ClickHouseError) throw new Error(`ClickHouse stopped at the step "${name}": ${withoutValues(error.raw)}\nNothing is lost. Once that is solved, start Vigie again: it goes on from this step.`);
      throw error;
    }
    await onTheDisk();
    await exec(`INSERT INTO migration (Id, Name) VALUES (${index + 1}, '${name}')`);
  }
  // Also when all the steps are done: someone who went back to version 1 for a day, and upgrades again, has a day that was never worked out.
  await (await import("./state/totals.ts")).workOutToday();
  for (const statement of await columnsToMake()) await exec(statement);
  for (const view of VIEWS) await exec(onOwnColumns(view), { settings: { allow_suspicious_low_cardinality_types: 1 } });
}

/** A Vigie from before moved a table aside, then the new one in its place, and the power went in between: what was aside is the table. */
async function endHalfRenames() {
  const names = new Set((await ask<{ name: string }>("SELECT name FROM system.tables WHERE database = currentDatabase()")).map(({ name }) => name));
  for (const table of COPIED) if (!names.has(table) && names.has(`${table}_before`)) await exec(`RENAME TABLE ${table}_before TO ${table}`);
}

/** How each table lets go of its old rows, as someone may have written it. Empty when it keeps them for ever. */
async function expiriesNow() {
  const rows = await ask<{ name: string; rule: string }>("SELECT name, extract(engine_full, ' TTL (.+?)(?: SETTINGS |$)') AS rule FROM system.tables WHERE database = currentDatabase()");
  return Object.fromEntries(rows.map(({ name, rule }) => [name, rule]));
}

/** Columns and indexes that make reading faster, those that are not there yet. */
export async function columnsToMake() {
  const [columns, indexes] = await Promise.all([
    ask<Known[number]>("SELECT table, name FROM system.columns WHERE database = currentDatabase() AND table IN ('spans', 'logs')"),
    ask<Known[number]>("SELECT table, name FROM system.data_skipping_indices WHERE database = currentDatabase()"),
  ]);
  return lacking(columns, indexes);
}

/** What the next start will do to ClickHouse. */
export async function pendingSteps() {
  const recorded = await query("SELECT 1 FROM system.tables WHERE database = currentDatabase() AND name = 'migration'");
  const [{ version } = { version: 0 }] = recorded.length ? await query<{ version: number }>("SELECT max(Id) AS version FROM migration") : [];
  return TELEMETRY_MIGRATIONS.slice(version).map(({ name }) => name);
}

/** Environments that have telemetry. Empty while ClickHouse is away, as when a command runs before the server. */
export async function environmentsSeen() {
  const rows = await query<{ name: string }>("SELECT DISTINCT Environment AS name FROM logs UNION DISTINCT SELECT DISTINCT Environment FROM trace_index UNION DISTINCT SELECT DISTINCT Environment FROM req_1m").catch(() => []);
  return rows.map(({ name }) => name).filter(Boolean).sort();
}
