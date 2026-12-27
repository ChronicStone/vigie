import { z } from "zod";
import { dbSql } from "../../api/database.ts";
import { HttpError } from "../../api/http.ts";
import { CONSOLE_TABLES, runConsole } from "../../api/metrics.ts";
import { typingSql } from "../../api/place.ts";
import { ClickHouseError } from "../../lib/clickhouse.ts";
import { clickHouseProblem, postgresProblem, type SqlProblem } from "../../lib/sql-help.ts";
import { appColumns, needsAppHere } from "../app-data.ts";
import { refuse } from "../refuse.ts";
import { scopeIn } from "../search.ts";
import { type Call, type Result, tool } from "../tool.ts";

const MACROS = /\$__(timeFilter|env|bucket)\b/;

export const sqlTool = tool({
  name: "sql",
  about: "Read-only SQL, when find, open and query cannot answer. telemetry is ClickHouse (call describe for its tables), app is the application's own Postgres. $__timeFilter(Timestamp) and $__env stand for since, until and environment.",
  needs: { argument: "source", otherwise: "telemetry", of: { telemetry: "sql:run", app: "app-data:sql" } },
  rows: 100,
  input: z.strictObject({
    sql: z.string().min(1).describe("One SELECT."),
    source: z.enum(["telemetry", "app"]).default("telemetry").describe("telemetry, or app for the application's database."),
  }),
  run: ({ sql, source }, call) => (source === "app" ? onApp(sql, call) : onTelemetry(sql, call)),
});

async function onTelemetry(sql: string, call: Call): Promise<Result> {
  const { rows, columns } = await typingSql(call.actor, () => runConsole({ ...scopeIn(call), sql })).catch((error: unknown) => {
    // Busy or away has nothing to do with this SQL.
    if (error instanceof ClickHouseError && error.problem !== "refused" && error.problem !== "heavy") throw error;
    if (error instanceof HttpError) wrong(clickHouseProblem(error instanceof ClickHouseError ? error.raw : error.text, sql, CONSOLE_TABLES));
    throw error;
  });
  const ignored = MACROS.test(sql) ? [] : ["since, until and environment changed nothing: this SQL uses none of $__timeFilter(Timestamp) and $__env. It read what the SQL says."];
  return answer(rows, columns.map(({ name }) => name), call, ignored);
}

async function onApp(sql: string, call: Call): Promise<Result> {
  needsAppHere(call);
  const { rows, columns } = await dbSql({ source: "pg", sql }, call.actor).catch(async (error: unknown) => {
    if (error instanceof HttpError) throw error;
    const { message, hint, errno, code } = error as { message: string; hint?: string; errno?: string; code?: string };
    return wrong(postgresProblem({ message, hint, code: errno ?? code }, sql, await appColumns()));
  });
  return answer(rows, columns, call, ["This is the application's database as it is now. since and until changed nothing."]);
}

const wrong = ({ says, fix }: SqlProblem): never => refuse(says, fix);

const answer = (rows: Record<string, unknown>[], columns: string[], { limit }: Call, notes: string[]): Result => ({
  data: rows.slice(0, limit),
  more: Math.max(0, rows.length - limit),
  understood: columns.length ? `Columns: ${columns.join(", ")}.` : undefined,
  notes: rows.length > limit ? [...notes, `Only the first ${limit} rows are here. limit goes up to 500, and SQL can count or group.`] : notes,
  // Rows were read with success and none matched: that is a zero the SQL itself decided on.
  nothing: rows.length ? undefined : { because: "none", says: "The SQL ran and matched no row." },
});
