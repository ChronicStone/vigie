import type { LogListRow } from "@server/api/logs.ts";
import { ownNames } from "../../../server/lib/own-names.ts";
import { clock, day, length } from "@web/lib/say.ts";
import { amount, valueSaid } from "./words.ts";
import { Amount, Beside, columnsOf, type Columns, Hidden, Level, Read, Recorded, Said } from "../kit/index.ts";

export const LEVEL: Record<string, string> = ownNames({ fatal: "error", error: "error", warn: "warn", debug: "debug", trace: "debug" });
export const isError = ({ level }: Pick<LogListRow, "level">) => level === "error" || level === "fatal";
const levelOf = ({ level }: LogListRow) => LEVEL[level] ?? level;
/** Whether a line went wrong. */
export const markOf = (one: LogListRow) => isError(one) || (one.level === "warn" ? "warn" as const : false);
export const idOf = ({ id }: LogListRow) => id;

/** Its words without what has a column: `GET /v1/cart 200 in 69ms` ends on its status and on how long it took. Only when they say the same. */
export function lineOf({ body, status, duration }: Pick<LogListRow, "body" | "status" | "duration">) {
  const [, words = "", answered, ms] = /^(.*?)( \d{3})?(?: in (\d+) ?ms)?$/s.exec(body) ?? [];
  if (!words || (answered && Number(answered) !== status) || (ms !== undefined && Math.abs(Number(ms) - duration) > 1)) return body;
  return words;
}

/** What these lines have, so which columns there are. `service`: the longest there is, in letters, and 0 when all of them are of one. `shared`: how all of them begin, `shop-`, which says nothing. */
type Told = { service: number; shared: string; status: boolean; took: boolean };
export const toldBy = (rows: readonly LogListRow[]): Told => ({
  ...namedBy([...new Set(rows.map(({ service }) => service))]),
  status: rows.some(({ status }) => status > 0), took: rows.some(({ duration }) => duration > 0),
});
function namedBy(names: readonly string[]): Pick<Told, "service" | "shared"> {
  if (names.length < 2) return { service: 0, shared: "" };
  let shared = names[0]!;
  while (!names.every((name) => name.startsWith(shared) && name !== shared)) shared = shared.slice(0, shared.slice(0, -1).lastIndexOf("-") + 1);
  return { service: Math.max(...names.map(({ length }) => length)) - shared.length, shared };
}

/** A field somebody chose, under the name a search has for it. `wide`: the letters of its longest value. */
export type Also = { field: string; isNumber: boolean; wide: number };
/** A number in what it counts: "105 KB". A status is a number that counts nothing. */
const cellSaid = (field: string, isNumber: boolean, value: string) => (isNumber && value !== "" && Number.isFinite(Number(value)) && !/status/i.test(field) ? amount(field, Number(value)) : valueSaid(field, value));
export const alsoOf = (fields: readonly { field: string; isNumber: boolean }[], rows: readonly LogListRow[] = []): Also[] =>
  fields.map((one, nth) => ({ ...one, wide: Math.max(one.field.length, ...rows.slice(0, 100).map(({ cells }) => cellSaid(one.field, one.isNumber, cells?.[nth] ?? "").length)) }));

/** What a chosen field says on a line: a number with its unit in grey, anything else as it was recorded. */
const Cell = ({ field, isNumber, value }: { field: string; isNumber: boolean; value: string }) => { const said = cellSaid(field, isNumber, value); return isNumber && /\s/.test(said) ? <Amount>{said}</Amount> : <Recorded name={field}>{said}</Recorded>; };

const line = columnsOf<LogListRow>();
/** The most letters of a service that a line gives up its words for. */
const NAMED = 32;
/** `beside`: a drawer covers the end of the lines, and what is left is for the time and the words. The time is whole on every line, and in one column. On a phone it is followed by the words, and where no level is written it wears its colour. `dated`: they are of other days. */
export const lineColumns = ({ words, narrow, beside, dated, told: { service, shared, status, took }, also }: { /** Marked in each line. */ words: readonly string[]; narrow: boolean; beside: boolean; dated: boolean; told: Told; /** Fields somebody chose to have beside each line. */ also: readonly Also[] }): Columns<LogListRow> => [
  line.accessor("t", { header: "Time", enableSorting: false, cell: ({ row: { original: one } }) => { const at = dated ? `${day(one.t)} ${clock(one.t, "second")}` : clock(one.t, "thousandth"); return <time>{(narrow || beside) && markOf(one) ? <Level of={levelOf(one)}>{at}</Level> : at}{(narrow || beside) && <Hidden>{levelOf(one)}</Hidden>}</time>; }, meta: { width: dated ? "148px" : "128px", phone: dated ? "138px" : "124px", quiet: true } }),
  ...(beside ? [] : [line.accessor("level", { header: "Level", enableSorting: false, cell: ({ row: { original: one } }) => <Level>{levelOf(one)}</Level>, meta: { width: "60px", phone: false } })]),
  ...(service && !beside ? [line.accessor("service", { header: "Service", enableSorting: false, cell: (cell) => <span title={cell.getValue()}>{cell.getValue().slice(shared.length)}</span>, meta: { width: `${Math.round(Math.min(NAMED, service) * 7.1) + 24}px`, phone: false, quiet: true } })] : []),
  line.accessor("body", { header: "Line", enableSorting: false, cell: ({ row: { original: one } }) => <Beside of={beside ? one.tells : one.tells.filter(([name]) => !also.some(({ field }) => field === name))} also={one.phrases}><Said words={words}>{lineOf(one)}</Said></Beside>, meta: { width: "minmax(220px, 1fr)", phone: "minmax(0, 1fr)", waits: "name" } }),
  ...(beside ? [] : also.map(({ field, isNumber, wide }, nth) => line.display({ id: `field ${field}`, header: field, cell: ({ row: { original: one } }) => <Cell field={field} isNumber={isNumber} value={one.cells?.[nth] ?? ""} />, meta: { width: `${Math.round(Math.min(NAMED, wide) * 7.1) + 40}px`, align: isNumber ? "end" as const : undefined, phone: false } }))),
  ...(status ? [line.accessor("status", { header: "Status", enableSorting: false, cell: (cell) => cell.getValue() > 0 && <Read as="status">{String(cell.getValue())}</Read>, meta: { width: "68px", align: "end", phone: false, spare: true } })] : []),
  ...(took ? [line.accessor("duration", { header: "Duration", enableSorting: false, cell: (cell) => cell.getValue() > 0 && length(cell.getValue()), meta: { width: "88px", align: "end", phone: false } })] : []),
];
