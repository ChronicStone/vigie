import { query } from "../lib/clickhouse.ts";
import { clockOf, line, paramsOf, SLOT } from "./clock.ts";
import { where, type ScopeInput } from "./http.ts";

export type CommandRun = { id: string; at: number; name: string; args: string; exit: string; took: number; failed: boolean; service: string; host: string; error: string; trace: string };

const MOST = 500;
/** An app may say it failed, or only leave with a code. */
const FAILED = "(Outcome = 'failed' OR LogAttributes['command.exitCode'] NOT IN ('', '0'))";

/** The commands the app ran by hand or on a deploy: each one is a run that no queue gave to a worker. */
export async function commandRuns(input: ScopeInput): Promise<{ rows: CommandRun[]; failed: number; finished: number; trend: { failed: (number | null)[]; finished: (number | null)[] } }> {
  const clock = clockOf(input, 60);
  const params = paramsOf(clock);
  // An app may give the event of its command a name of its own.
  const ran = `${where(clock.scope)} AND (Operation = 'command.run' OR LogAttributes['command.name'] != '')`;
  const [rows, slots] = await Promise.all([
    query<Omit<CommandRun, "failed"> & { failed: number }>(
      `SELECT EventId AS id, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, LogAttributes['command.name'] AS name, LogAttributes['command.args'] AS args, LogAttributes['command.exitCode'] AS exit, toFloat64OrZero(LogAttributes['command.durationMs']) AS took, ${FAILED} AS failed, ServiceName AS service, InstanceId AS host, LogAttributes['error.message'] AS error, TraceId AS trace FROM logs WHERE ${ran} ORDER BY Timestamp DESC LIMIT ${MOST}`,
      { params },
    ),
    query<{ slot: number; failed: number; finished: number }>(`SELECT ${SLOT("Timestamp")} AS slot, countIf(${FAILED}) AS failed, countIf(NOT ${FAILED}) AS finished FROM logs WHERE ${ran} GROUP BY slot`, { params }),
  ]);
  const sum = (of: "failed" | "finished") => slots.reduce((all, slot) => all + Number(slot[of]), 0);
  const trend = (of: "failed" | "finished") => line(clock, slots, (slot) => Number(slot[of]), 0);
  return { rows: rows.map((row) => ({ ...row, failed: Boolean(row.failed) })), failed: sum("failed"), finished: sum("finished"), trend: { failed: trend("failed"), finished: trend("finished") } };
}
