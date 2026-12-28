import type { LogListRow } from "@server/api/logs.ts";
import { ownNames } from "../../../server/lib/own-names.ts";
import { clock, length } from "@web/lib/say.ts";
import { Beside, columnsOf, type Columns, Hidden, Level, Read, Said } from "../kit/index.ts";

export const LEVEL: Record<string, string> = ownNames({ fatal: "error", error: "error", warn: "warn", debug: "debug", trace: "debug" });
export const isError = ({ level }: Pick<LogListRow, "level">) => level === "error" || level === "fatal";
const levelOf = ({ level }: LogListRow) => LEVEL[level] ?? level;
/** What its edge says of a line. */
export const markOf = (one: LogListRow) => isError(one) || (one.level === "warn" ? "warn" as const : false);
export const idOf = ({ id }: LogListRow) => id;

/** Its words without what has a column: `GET /v1/cart 200 in 69ms` ends on its status and on how long it took. Only when they say the same. */
export function lineOf({ body, status, duration }: Pick<LogListRow, "body" | "status" | "duration">) {
  const [, words = "", answered, ms] = /^(.*?)( \d{3})?(?: in (\d+) ?ms)?$/s.exec(body) ?? [];
  if (!words || (answered && Number(answered) !== status) || (ms !== undefined && Math.abs(Number(ms) - duration) > 1)) return body;
  return words;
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
/** `beside`: a drawer covers the end of the lines, and what is left is for the time and the words. The time is whole on every line, and in one column. On a phone it is followed by the words, and the mark on the edge says the level. */
export const lineColumns = ({ words, narrow, beside, told: { service, status, took } }: { /** Marked in each line. */ words: readonly string[]; narrow: boolean; beside: boolean; told: Told }): Columns<LogListRow> => [
  line.accessor("t", { header: "Time", enableSorting: false, cell: ({ row: { original: one } }) => <time>{clock(one.t, "thousandth")}{(narrow || beside) && <Hidden>{levelOf(one)}</Hidden>}</time>, meta: { width: "128px", phone: "124px", quiet: true } }),
  ...(beside ? [] : [line.accessor("level", { header: "Level", enableSorting: false, cell: ({ row: { original: one } }) => <Level>{levelOf(one)}</Level>, meta: { width: "60px", phone: false } })]),
  ...(service && !beside ? [line.accessor("service", { header: "Service", enableSorting: false, cell: (cell) => <Read>{cell.getValue()}</Read>, meta: { width: `${Math.round(Math.min(NAMED, service) * 7.1) + 24}px`, phone: false, quiet: true } })] : []),
  line.accessor("body", { header: "Line", enableSorting: false, cell: ({ row: { original: one } }) => <><Said words={words}>{lineOf(one)}</Said><Beside of={one.tells} also={one.phrases} /></>, meta: { width: "minmax(220px, 1fr)", phone: "minmax(0, 1fr)", waits: "name" } }),
  ...(status ? [line.accessor("status", { header: "Status", enableSorting: false, cell: (cell) => cell.getValue() > 0 && <Read as="status">{String(cell.getValue())}</Read>, meta: { width: "68px", align: "end", phone: false, spare: true } })] : []),
  ...(took ? [line.accessor("duration", { header: "Duration", enableSorting: false, cell: (cell) => cell.getValue() > 0 && length(cell.getValue()), meta: { width: "88px", align: "end", phone: false } })] : []),
];
