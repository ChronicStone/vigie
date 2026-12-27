import type { TraceLine } from "@server/api/trace-list.ts";
import { clock, day, length, share } from "@web/lib/say.ts";
import { FAMILY, shadeOf } from "@web/lib/steps.ts";
import { columnsOf, type Columns, Legend, Name, Shares, Tag } from "../kit/index.ts";

/** What the next wait of the list must know of it. */
export type Listed = { customers: boolean; says: boolean };
export const listedOf = (rows: readonly TraceLine[]): Listed => ({ customers: rows.some(({ customer }) => customer), says: rows.some(({ says }) => says) });

/** How much of the column a trace fills, out of a hundred. Twice as long is ten times the time: 20 ms and 4 s are both read. */
const longOf = (ms: number) => Math.min(100, Math.max(24, ((Math.log10(Math.max(1, ms)) - 0.4) / 3.8) * 100));
/** The status, or a word: the reason is in the rail, where it is whole. */
const reasonOf = ({ why }: TraceLine) => /^\d{3}\b/.exec(why)?.[0] ?? "Failed";

const line = columnsOf<TraceLine>();
/** `dated`: more than a day, where an hour alone would not say which. */
export const traceColumns = ({ dated, customers, says }: Listed & { dated: boolean }): Columns<TraceLine> => [
  line.accessor("t", { header: "At", enableSorting: false, cell: (cell) => <time>{dated ? `${day(cell.getValue())} ${clock(cell.getValue())}` : clock(cell.getValue(), "second")}</time>, meta: { width: dated ? "124px" : "96px", phone: customers ? "92px" : "minmax(0, 1fr)" } }),
  line.accessor("name", { header: "Trace", enableSorting: false, cell: ({ row: { original: one } }) => <Name plain bare of={{ is: "trace", id: one.id, name: [one.method, one.name].filter(Boolean).join(" ") }} after={one.bad ? <Tag>{reasonOf(one)}</Tag> : undefined} />, meta: { width: "minmax(260px, 1fr)", phone: "under", waits: "name" } }),
  ...(says ? [line.accessor((one) => one.says ?? "", { id: "says", header: "About", enableSorting: false, meta: { width: "minmax(120px, 0.6fr)", phone: false } })] : []),
  ...(customers ? [line.accessor((one) => one.customer?.name ?? "", { id: "customer", header: "Customer", enableSorting: false, meta: { width: "minmax(120px, 170px)", phone: "minmax(0, 1fr)" } })] : []),
  line.accessor((one) => one.parts.length, { id: "parts", header: () => <Legend else="Time" of={SHOWN} />, enableSorting: false, cell: ({ row: { original: one } }) => <Shares of={100} parts={one.parts.map(([kind, part]) => ({ id: kind, label: FAMILY[kind], value: part * longOf(one.duration), as: shadeOf(kind) }))} format={(value) => share(value / longOf(one.duration))} />, meta: { width: "108px", phone: false, waits: "bar" } }),
  line.accessor("duration", { header: "Took", enableSorting: false, cell: (cell) => length(cell.getValue()), meta: { width: "92px", align: "end", phone: "84px" } }),
];
const SHOWN = (["code", "database", "provider", "cache"] as const).map((kind) => ({ id: kind, label: FAMILY[kind], as: kind }));
