import { type ReactNode, useMemo } from "react";
import type { WorkerRow } from "@server/api/workers.ts";
import * as say from "@web/lib/say.ts";
import { type Asked, Block, columnsOf, type Columns, Read, Sketch, Table, usePlan } from "../kit/index.ts";
import css from "./list.module.css";
import { memoryOf } from "./worker.tsx";

const row = columnsOf<WorkerRow>();
/** So few that each has the room of a drawing. */
const FEW = 4;
const columnsFor = (slots: number | null, large: boolean): Columns<WorkerRow> => [
  row.accessor("name", { header: "Worker", cell: (cell) => <Read>{cell.getValue()}</Read>, meta: { width: "minmax(184px, 1fr)", phone: "minmax(0, 3fr)", waits: "name" } }),
  row.accessor((one) => one.beats.length, { id: "beats", header: "Signs of life", enableSorting: false, cell: ({ row: { original } }) => <Sketch of={{ is: "signs", values: original.beats, gone: original.silent }} height={large ? 54 : 30} />, meta: { width: "minmax(120px, 4fr)", phone: "minmax(0, 2fr)", waits: "bar" } }),
  row.accessor("perMinute", { header: "Runs/min", cell: ({ row: { original } }) => <span className={original.silent ? css.late : undefined}>{say.count(Math.round(original.perMinute))}</span>, meta: { width: "84px", align: "end", phone: false } }),
  row.accessor((one) => one.holds.length, { id: "busy", header: "Busy", cell: (cell) => <span className={css.quiet}>{slots ? `${say.count(cell.getValue())} of ${say.count(slots)}` : say.count(cell.getValue())}</span>, meta: { width: "88px", align: "end", phone: false } }),
  row.accessor((one) => one.memory ?? -1, { id: "memory", header: "Memory", cell: ({ row: { original } }) => <span className={css.quiet}>{original.memory === null ? "" : memoryOf(original.memory)}</span>, meta: { width: "88px", align: "end", phone: false, roomy: true } }),
  row.accessor("last", { header: "Last sign", cell: ({ row: { original } }) => <span className={original.silent ? css.late : css.quiet}>{say.ago(original.last).replace(" ago", "")}</span>, meta: { width: "104px", align: "end", phone: "76px" } }),
];

/** Every worker, those that went silent first. Without rows, as many wait as last time. */
export function Workers({ asked, rows, slots, selected, onSelect, empty, children }: { /** What stands over the list. */ children: ReactNode; asked: Asked<unknown>; rows?: WorkerRow[]; slots: number | null; selected?: string; onSelect: (name: string) => void; empty: ReactNode }) {
  const large = usePlan("few workers", rows && rows.length <= FEW, true);
  const columns = useMemo(() => columnsFor(slots, large), [slots, large]);
  return <Block list title="Workers">{children}<Table tall={!large} pair={large && "drawn"} fit={rows?.length !== 0} label="Workers" of={asked} columns={columns} rows={rows} rowId={({ name }) => name} selected={selected} onSelect={onSelect} empty={empty} /></Block>;
}
