import type { TraceIs, TraceKind, TraceLine } from "@server/api/trace-list.ts";
import { clock, count, day, length, share } from "@web/lib/say.ts";
import { FAMILY, shadeOf } from "@web/lib/steps.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Go } from "@web/lib/go.tsx";
import { Amount, columnsOf, type Columns, Name, RowEnd, Shares, Tag } from "../kit/index.ts";

/** The work around the steps comes last: it is what is left. */
const KINDS: TraceKind[] = ["database", "cache", "provider", "model", "code"];
/** What the next wait of the list must know of it. */
export type Listed = { customers: boolean; says: boolean; /** What time was spent on, a shade each: a model is a provider like another. */ kinds: TraceKind[] };
export const listedOf = (rows: readonly TraceLine[]): Listed => ({ customers: rows.some(({ customer }) => customer), says: rows.some(({ says }) => says), kinds: KINDS.filter((kind) => rows.some(({ parts }) => parts.some(([one]) => shadeOf(one) === kind))) });

/** The status, or a word: the reason is in the rail, where it is whole. */
const reasonOf = ({ why }: TraceLine) => /^\d{3}\b/.exec(why)?.[0] ?? "Failed";

const line = columnsOf<TraceLine>();
/** What a trace is, with its method in a column of its own. A page that loads has a word there too. */
const subjectOf = ({ id, method, name }: TraceLine): Subject => {
  const [, verb = method, path = name] = /^(load) (\/.*)$/.exec(name) ?? [];
  return verb ? { is: "route", method: verb, route: path } : { is: "trace", id, name };
};
/** A page that loads, and asked nothing: all of its time is the browser's, and there is nothing to break down. */
const isRead = ({ name, parts }: TraceLine) => name.startsWith("load /") && parts.every(([kind]) => kind === "code");
const CALLED = { request: "Route", job: "Job", all: "Trace" } as const;
/** `dated`: more than a day, where an hour alone would not say which. */
export const traceColumns = ({ is, dated, customers, says }: Omit<Listed, "kinds"> & { is?: TraceIs; dated: boolean }): Columns<TraceLine> => [
  line.accessor("name", { header: CALLED[is ?? "all"], enableSorting: false, cell: ({ row: { original: one } }) => <Name plain bare of={subjectOf(one)} after={one.bad ? <Tag>{reasonOf(one)}</Tag> : undefined} />, meta: { width: "minmax(232px, 1.4fr)", phone: "minmax(0, 1fr)", waits: "call" } }),
  line.accessor("t", { header: "Started", cell: (cell) => <time>{dated ? `${day(cell.getValue())} ${clock(cell.getValue())}` : clock(cell.getValue(), "second")}</time>, meta: { width: dated ? "124px" : "104px", phone: dated ? "108px" : "80px", quiet: true } }),
  ...(says ? [line.accessor((one) => one.says ?? "", { id: "says", header: "About", enableSorting: false, meta: { width: "minmax(120px, 0.6fr)", phone: false } })] : []),
  ...(customers ? [line.accessor((one) => one.customer?.name ?? "", { id: "customer", header: "Customer", enableSorting: false, meta: { width: "minmax(120px, 190px)", phone: false } })] : []),
  line.accessor((one) => one.parts.length, { id: "parts", header: "Time breakdown", enableSorting: false, cell: ({ row: { original: one } }) => isRead(one) ? <span>In the browser</span> : <Shares parts={one.parts.toSorted(([a], [b]) => KINDS.indexOf(a) - KINDS.indexOf(b)).map(([kind, part]) => ({ id: kind, label: FAMILY[kind], value: part, as: shadeOf(kind) }))} format={(value) => share(value)} />, meta: { width: "minmax(124px, 1fr)", phone: false, waits: "bar", quiet: true } }),
  line.accessor("spans", { header: "Steps", enableSorting: false, cell: (cell) => count(cell.getValue()), meta: { width: "76px", align: "end", phone: false } }),
  line.accessor("duration", { header: "Duration", cell: (cell) => <strong><Amount>{length(cell.getValue())}</Amount></strong>, meta: { width: "104px", align: "end", phone: "96px" } }),
  line.display({ id: "open", header: "", cell: ({ row: { original: { id } } }) => <RowEnd render={<Go {...toOf({ is: "trace", id })} />}>Open trace</RowEnd>, meta: { width: "124px", align: "end", phone: false, waits: "nothing" } }),
];
