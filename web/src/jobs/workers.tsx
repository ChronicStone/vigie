import { type ReactNode, useMemo } from "react";
import type { WorkerRow } from "@server/api/workers.ts";
import * as say from "@web/lib/say.ts";
import { type Asked, BeatLine, Block, columnsOf, type Columns, Read, Table } from "../kit/index.ts";
import css from "./list.module.css";
import { memoryOf } from "./worker.tsx";

const row = columnsOf<WorkerRow>();
const columnsFor = (slots: number | null): Columns<WorkerRow> => [
  row.accessor("name", { header: "Worker", cell: (cell) => <Read>{cell.getValue()}</Read>, meta: { width: "minmax(196px, 1fr)", phone: "minmax(120px, 1fr)", waits: "name" } }),
  row.accessor((one) => one.beats.length, { id: "beats", header: "Signs of life", enableSorting: false, cell: ({ row: { original } }) => <BeatLine beats={original.beats} bad={original.silent} />, meta: { width: "minmax(120px, 2fr)", phone: false, waits: "bar" } }),
  row.accessor("perMinute", { header: "Runs/min", cell: ({ row: { original } }) => <span className={original.silent ? css.late : undefined}>{say.count(Math.round(original.perMinute))}</span>, meta: { width: "92px", align: "end", phone: false } }),
  row.accessor((one) => one.holds.length, { id: "busy", header: "Busy", cell: (cell) => <span className={css.quiet}>{slots ? `${say.count(cell.getValue())} of ${say.count(slots)}` : say.count(cell.getValue())}</span>, meta: { width: "96px", align: "end", phone: "88px" } }),
  row.accessor((one) => one.memory ?? -1, { id: "memory", header: "Memory", cell: ({ row: { original } }) => <span className={css.quiet}>{original.memory === null ? "" : memoryOf(original.memory)}</span>, meta: { width: "88px", align: "end", phone: false, roomy: true } }),
  row.accessor("last", { header: "Last sign", cell: ({ row: { original } }) => <span className={original.silent ? css.late : css.quiet}>{say.ago(original.last)}</span>, meta: { width: "120px", align: "end", phone: "104px" } }),
];

/** Every worker, those that went silent first. Without rows, as many wait as last time. */
export function Workers({ asked, rows, slots, selected, onSelect, empty, children }: { /** What stands over the list. */ children: ReactNode; asked: Asked<unknown>; rows?: WorkerRow[]; slots: number | null; selected?: string; onSelect: (name: string) => void; empty: ReactNode }) {
  const columns = useMemo(() => columnsFor(slots), [slots]);
  return <Block list title="Workers">{children}<Table tall fit={rows?.length !== 0} label="Workers" of={asked} columns={columns} rows={rows} rowId={({ name }) => name} selected={selected} onSelect={onSelect} empty={empty} /></Block>;
}
