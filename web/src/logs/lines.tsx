import type { LogListRow } from "@server/api/logs.ts";
import { ownNames } from "../../../server/lib/own-names.ts";
import { clock, day } from "@web/lib/say.ts";
import { columnsOf, type Columns, Level, Read, Said } from "../kit/index.ts";

export const LEVEL: Record<string, string> = ownNames({ fatal: "error", error: "error", warn: "warn", debug: "debug", trace: "debug" });
export const isError = ({ level }: Pick<LogListRow, "level">) => level === "error" || level === "fatal";
export const idOf = ({ id }: LogListRow) => id;

const line = columnsOf<LogListRow>();
/** The most letters of a service that a line gives up its words for. */
const NAMED = 32;
/** `dated`: more than a day, where an hour alone would not say which. `named`: the longest service there is, in letters, and 0 when all of them are of one. */
export const lineColumns = ({ words, dated, named }: { /** Marked in each line. */ words: readonly string[]; dated: boolean; named: number }): Columns<LogListRow> => [
  line.accessor("t", { header: "Time", cell: (cell) => <time>{`${dated ? `${day(cell.getValue())} ` : ""}${clock(cell.getValue(), "second")}`}</time>, meta: { width: dated ? "156px" : "104px", phone: dated ? "146px" : "92px" } }),
  line.accessor("level", { header: "Level", cell: (cell) => <Level>{LEVEL[cell.getValue()] ?? cell.getValue()}</Level>, meta: { width: "64px", phone: named ? "62px" : "minmax(0, 1fr)" } }),
  ...(named ? [line.accessor("service", { header: "Service", cell: (cell) => <Read>{cell.getValue()}</Read>, meta: { width: `${Math.round(Math.min(NAMED, named) * 7.7) + 24}px`, phone: "minmax(0, 1fr)" } })] : []),
  line.accessor("body", { header: "Line", cell: (cell) => <Said words={words}>{cell.getValue()}</Said>, meta: { width: "minmax(260px, 1fr)", phone: "under", waits: "name" } }),
];
/** The longest service of these lines, in letters. 0: they are all of one, which the lines need not say. */
export const namedIn = (rows: readonly LogListRow[]) => (rows.every(({ service }) => service === rows[0]!.service) ? 0 : rows.reduce((most, { service }) => Math.max(most, service.length), 0));
