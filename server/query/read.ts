import { ClickHouseError, queryWithStats } from "../lib/clickhouse.ts";

export type Statement = {
  sql: string;
  params: Record<string, string | number>;
  maxRows: number;
  /** Sent beside the text, where nothing written in the text can undo them. */
  settings: Record<string, string>;
  /** Holds text that a person wrote: the store then lets it change no setting at all, wherever the text asks for it. */
  typed: boolean;
};
export type Read = { rows: Record<string, unknown>[]; ms: number; rowsRead: number };
export type Reader = (statement: Statement) => Promise<Read>;
/** The store said no, or did not answer. */
export class ReadError extends Error {}

export const clickhouse: Reader = async ({ sql, params, maxRows, settings, typed }) => {
  try {
    const answer: Awaited<ReturnType<typeof queryWithStats<Record<string, unknown>>>> & { exception?: string } = await queryWithStats(sql, { maxRows, settings, params, readonly: typed });
    // ClickHouse can fail after it began to answer. It then says 200, with the rows it had: half an answer that looks whole.
    if (answer.exception || !answer.statistics) throw new ReadError(answer.exception ?? "The answer stopped halfway.");
    return { rows: answer.data, ms: Math.round(answer.statistics.elapsed * 1000), rowsRead: answer.statistics.rows_read };
  } catch (error) {
    if (error instanceof ReadError) throw error;
    throw new ReadError(error instanceof ClickHouseError && error.problem !== "unreachable" ? error.raw : "Vigie's database does not answer.", { cause: error });
  }
};
