import { APPLICATION } from "../api/place.ts";
import { appDb, isSecretColumn, readOnly } from "../lib/appdb.ts";
import { environmentSaid } from "./place.ts";
import { refuse } from "./refuse.ts";
import { type Call } from "./tool.ts";

/** Vigie reads one application's database: the first project's, in its main environment. */
export function needsAppHere(call: Call) {
  if (call.project !== APPLICATION.project || call.environment !== APPLICATION.environment) refuse(`The only application database Vigie reads is the one of ${environmentSaid(APPLICATION)}.`, `Ask with environment "${environmentSaid(APPLICATION)}".`);
  if (!appDb()) refuse("No application database is connected to this Vigie.", "Whoever runs the server can set VIGIE_APP_DATABASE_URL to a read-only role. Telemetry works without it.");
}

/** Every table with its columns, without those that hold credentials. */
export async function appColumns(): Promise<Record<string, string[]>> {
  const rows = await readOnly<{ table: string; column: string }>(`SELECT table_name AS "table", column_name AS "column" FROM information_schema.columns WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`, [], 5_000);
  const tables: Record<string, string[]> = {};
  for (const { table, column } of rows) if (!isSecretColumn(table, column)) (tables[table] ??= []).push(column);
  return tables;
}
