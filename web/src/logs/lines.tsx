import type { LogListRow } from "@server/api/logs.ts";
import { ownNames } from "../../../server/lib/own-names.ts";
import { clock, day, length } from "@web/lib/say.ts";
import { columnsOf, type Columns, Level, Read, Said } from "../kit/index.ts";

export const LEVEL: Record<string, string> = ownNames({ fatal: "error", error: "error", warn: "warn", debug: "debug", trace: "debug" });
export const isError = ({ level }: Pick<LogListRow, "level">) => level === "error" || level === "fatal";
export const idOf = ({ id }: LogListRow) => id;

/** Its words without what has a column: `GET /v1/cart 200 in 69ms` ends on its status and on how long it took. Only when they say the same. */
export function lineOf({ body, status, duration }: Pick<LogListRow, "body" | "status" | "duration">, keepsStatus = false) {
  const [, words = "", answered = "", ms] = /^(.*?)( \d{3})?(?: in (\d+) ?ms)?$/s.exec(body) ?? [];
  if (!words || (answered && Number(answered) !== status) || (ms !== undefined && Math.abs(Number(ms) - duration) > 1)) return body;
  return keepsStatus ? words + answered : words;
}

/** What these lines have, so which columns there are. `service`: the longest there is, in letters, and 0 when all of them are of one. */
export type Told = { service: number; status: boolean; took: boolean };
export const toldBy = (rows: readonly LogListRow[]): Told => ({
  service: rows.every(({ service }) => service === rows[0]!.service) ? 0 : rows.reduce((most, { service }) => Math.max(most, service.length), 0),
  status: rows.some(({ status }) => status > 0), took: rows.some(({ duration }) => duration > 0),
});

const line = columnsOf<LogListRow>();
/** The most letters of a service that a line gives up its words for. */
const NAMED = 32;
/** `dated`: more than a day, where an hour alone would not say which. `narrow`: on a phone the status stays in the line, which has no column for it. */
export const lineColumns = ({ words, dated, narrow, told: { service, status, took } }: { /** Marked in each line. */ words: readonly string[]; dated: boolean; narrow: boolean; told: Told }): Columns<LogListRow> => [
  line.accessor("t", { header: "Time", cell: (cell) => <time>{`${dated ? `${day(cell.getValue())} ` : ""}${clock(cell.getValue(), "second")}`}</time>, meta: { width: dated ? "156px" : "104px", phone: dated ? "146px" : "92px", quiet: true } }),
  line.accessor("level", { header: "Level", cell: (cell) => <Level>{LEVEL[cell.getValue()] ?? cell.getValue()}</Level>, meta: { width: "64px", phone: service ? "62px" : "minmax(0, 1fr)" } }),
  ...(service ? [line.accessor("service", { header: "Service", cell: (cell) => <Read>{cell.getValue()}</Read>, meta: { width: `${Math.round(Math.min(NAMED, service) * 7.7) + 24}px`, phone: "minmax(0, 1fr)", quiet: true } })] : []),
  line.accessor("body", { header: "Line", cell: ({ row: { original } }) => <Said words={words}>{lineOf(original, narrow)}</Said>, meta: { width: "minmax(220px, 1fr)", phone: "over", waits: "name" } }),
  ...(status && !narrow ? [line.accessor("status", { header: "Status", cell: (cell) => cell.getValue() > 0 && <Read as="status">{String(cell.getValue())}</Read>, meta: { width: "72px", align: "end", phone: "60px" } })] : []),
  ...(took ? [line.accessor("duration", { header: "Duration", cell: (cell) => cell.getValue() > 0 && length(cell.getValue()), meta: { width: "92px", align: "end", phone: "84px" } })] : []),
];
