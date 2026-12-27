import type { EventRow, EventTable } from "@server/api/events.ts";
import * as say from "@web/lib/say.ts";
import { columnsOf, type Columns, Legend, Level, longestOf, Name, Recorded, Said, Shares, Tag } from "../kit/index.ts";
import { amount, labelOf, partOf, shadeAt, valueSaid } from "./words.ts";

/** What the next wait of the list must know of it. */
export type Listed = { title: string | null; main: { field: string; wide: number } | null; spent: string[]; columns: { field: string; isNumber: boolean; wide: number }[] };
export const FIRST: Listed = { title: "page", main: { field: "took", wide: 6 }, spent: [], columns: [] };
/** `wide`: the letters of the longest value of its first rows. */
export const listedOf = ({ title, main, spent, fields }: EventTable, columns: readonly string[], rows: readonly EventRow[] = []): Listed => ({
  title, spent,
  main: main === null ? null : { field: main, wide: Math.max(6, ...rows.map((row) => (row.main === null ? 0 : amount(main, row.main).length))) },
  columns: columns.map((field, nth) => {
    const isNumber = fields.find((one) => one.field === field)?.is === "number";
    return { field, isNumber, wide: Math.max(Math.min(14, labelOf(field).length), ...rows.map(({ cells }) => cellSaid(field, isNumber, cells[nth] ?? "").length)) };
  }),
});
/** A number in what it counts: "105 KB". A status is a number that counts nothing. */
const cellSaid = (field: string, isNumber: boolean, value: string) => (isNumber && value !== "" && Number.isFinite(Number(value)) && !/status/i.test(field) ? amount(field, Number(value)) : valueSaid(field, value));

const isFailed = ({ level }: EventRow) => level === "error" || level === "fatal";
const sumOf = ({ spent }: EventRow) => spent.reduce((sum, one) => sum + one, 0);
export const longestIn = (rows: readonly EventRow[] = []) => longestOf(rows.map(sumOf));
const wideOf = (letters: number, most = 220) => `${Math.round(Math.min(most, Math.max(84, letters * 7.7 + 34)))}px`;

const row = columnsOf<EventRow>();
/** When, what it is about, the fields that were chosen, where its time went, how long it took. `dated`: more than a day, where an hour alone would not say which. `longest`: every bar is on its scale. */
export function eventColumns({ title, main, spent, columns }: Listed, { dated, longest, words: asked }: { dated: boolean; longest: number; /** Marked in each sentence. */ words: readonly string[] }): Columns<EventRow> {
  const [words, numbers] = [columns.filter(({ isNumber }) => !isNumber), columns.filter(({ isNumber }) => isNumber)];
  const cell = ({ field, isNumber, wide }: Listed["columns"][number], phone: string | false = false) => row.display({ id: field, header: labelOf(field), meta: { width: wideOf(wide), phone, align: isNumber ? "end" : undefined }, cell: ({ row: { original } }) => <Recorded name={field}>{cellSaid(field, isNumber, original.cells[columns.findIndex((one) => one.field === field)] ?? "")}</Recorded> });
  // On two lines: the hour, one word of it, how long, then what it is about.
  const [first, ...others] = words;
  const alone = !title || first ? undefined : "minmax(0, 1fr)";
  const when = row.accessor("t", { header: "At", enableSorting: false, cell: (at) => <time>{dated ? `${say.day(at.getValue())} ${say.clock(at.getValue())}` : say.clock(at.getValue(), "second")}</time>, meta: { width: dated ? "124px" : "96px", phone: alone ?? (dated ? "116px" : "92px") } });
  const last = main === null ? [] : [row.accessor("main", { header: labelOf(main.field), enableSorting: false, cell: (value) => (value.getValue() === null ? "" : amount(main.field, value.getValue()!)), meta: { width: wideOf(Math.max(main.wide + 1, labelOf(main.field).length), 160), align: "end", phone: "88px" } })];
  // A sentence that was sent is a line of the logs, and is read as one.
  if (title === null) return [
    when,
    row.accessor("level", { header: "Level", enableSorting: false, cell: (level) => <Level>{level.getValue()}</Level>, meta: { width: "64px", phone: "minmax(0, 1fr)" } }),
    row.accessor("title", { header: "Line", enableSorting: false, cell: (text) => <Said words={asked}>{text.getValue()}</Said>, meta: { width: "minmax(260px, 1fr)", phone: "under", waits: "name" } }),
    ...words.map((one) => cell(one)), ...numbers.map((one) => cell(one)), ...last,
  ];
  return [
    when,
    row.accessor("title", { header: labelOf(title), enableSorting: false, cell: ({ row: { original: one } }) => <Name plain bare of={{ is: "event", id: one.id, name: one.title }} after={isFailed(one) ? <Tag>Failed</Tag> : undefined} />, meta: { width: "minmax(220px, 1.4fr)", phone: "under", waits: "name" } }),
    ...(first ? [cell(first, "minmax(0, 1fr)")] : []),
    ...(spent.length > 1 ? [row.accessor(sumOf, { id: "spent", header: () => <Legend else="Time" of={spent.map((field, nth) => ({ id: field, label: partOf(field), as: shadeAt(nth) }))} />, enableSorting: false, cell: ({ row: { original: one } }) => <Shares of={longest} parts={spent.map((field, nth) => ({ id: field, label: partOf(field), value: one.spent[nth] ?? 0, as: shadeAt(nth) }))} format={say.length} />, meta: { width: "minmax(180px, 1fr)", phone: false, waits: "bar" } })] : []),
    ...others.map((one) => cell(one)), ...numbers.map((one) => cell(one)), ...last,
  ];
}
