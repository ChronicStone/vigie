import { useEffect } from "react";
import { num } from "@web/lib/format.ts";
import { spoken } from "@web/lib/spoken.ts";
import { written } from "@web/lib/write.ts";
import { type Columns, columnsOf, keepTime, lastTime, Recorded, Table } from "../kit/index.ts";

export type Cell = string | number | boolean | null;
export type Row = Record<string, Cell>;
export const isNumber = (value: Cell | undefined) => value !== null && value !== "" && typeof value !== "boolean" && Number.isFinite(Number(value));

const TRACE = /^trace_?id$/i;
/** As the store writes a time, in UTC. */
const MOMENT = /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d(\.\d+)?$/;
type Kept = { id: string; header: string; meta: Columns<Row>[number]["meta"] }[];
const kept = (title: string) => `columns ${title}`;
/** The columns of a table are known with its rows: they are there at once the next time. */
export function useColumns(title: string, columns: readonly { id?: string; header?: unknown; meta?: unknown }[]) {
  const said = JSON.stringify(columns.map(({ id, header, meta }) => ({ id, header, meta })));
  useEffect(() => keepTime(kept(title), JSON.parse(said)), [title, said]);
}
/** Rows as they came. A column that is empty everywhere is left out, and the longest text takes the room. Left out: they are on their way, in the columns of the last time. */
export function SqlRows({ title, rows, columns, onTrace }: { title: string; rows?: Row[]; columns?: readonly string[]; onTrace?: (trace: string) => void }) {
  if (rows && columns) return <Came {...{ title, rows, columns, onTrace }} />;
  const last = lastTime<Kept>(kept(title)) ?? [{ id: "name", header: "Name", meta: { width: "minmax(160px, 1fr)" } }];
  return <Table label={title} fit columns={last.map((one) => columnsOf<Row>().accessor((row) => row[one.id], one))} rows={undefined} rowId={() => ""} most={12} empty={null} />;
}

function Came({ title, rows, columns: names, onTrace }: { title: string; rows: Row[]; columns: readonly string[]; onTrace?: (trace: string) => void }) {
  const column = columnsOf<Row & { _id: string }>();
  const shown = names.filter((name) => !TRACE.test(name) && rows.some((row) => row[name] !== "" && row[name] !== null && row[name] !== undefined));
  const say = (name: string, value: Cell | undefined) => (typeof value === "string" && MOMENT.test(value) ? written(Date.parse(`${value.slice(0, 23).replace(" ", "T")}Z`), { kind: "time" }) : name === "t" && isNumber(value) ? written(Number(value), { kind: "time" }) : isNumber(value) && typeof value === "number" ? num(value) : written(value === undefined ? null : (value as string)));
  const lengths = Object.fromEntries(shown.map((name) => [name, Math.max(name.length, ...rows.slice(0, 100).map((row) => say(name, row[name]).length))]));
  const longest = shown.toSorted((a, b) => lengths[b]! - lengths[a]!)[0];
  const trace = names.find((name) => TRACE.test(name));
  const columns: Columns<Row & { _id: string }> = shown.map((name, i) => {
    const numbers = rows.every((row) => typeof row[name] === "number" || row[name] === null);
    return column.accessor((row) => row[name], { id: name, header: name === "t" ? "When" : spoken(name), cell: (cell) => { const value = cell.getValue() as Cell; return typeof value === "string" && !MOMENT.test(value) && !isNumber(value) ? <Recorded name={name}>{value}</Recorded> : say(name, value); }, meta: { width: name === longest ? "minmax(160px, 1fr)" : `${Math.min(260, Math.max(76, lengths[name]! * 8 + 40))}px`, ...(numbers && name !== "t" && { align: "end" as const }), ...(i > 1 && name !== longest && { phone: false as const }) } });
  });
  useColumns(title, columns);
  return <Table label={title} fit columns={columns} rows={rows.map((row, i) => ({ ...row, _id: String(i) }))} rowId={(row) => row._id} onOpen={trace && onTrace ? (id) => { const to = rows[Number(id)]?.[trace]; if (to) onTrace(String(to)); } : undefined} most={12} empty="Nothing in this period" />;
}
