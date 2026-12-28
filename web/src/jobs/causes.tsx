import { type ReactNode, useMemo } from "react";
import type { Cause } from "@server/api/runs.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Asked, type Columns, columnsOf, MiniBars, Name, Read, Table } from "../kit/index.ts";
import css from "./list.module.css";

const row = columnsOf<Cause>();
const ERROR = row.accessor("message", { header: "Error", cell: (cell) => <span className={css.lit} title={cell.getValue()}><Read as="error">{cell.getValue()}</Read></span>, meta: { width: "minmax(200px, 1fr)", phone: "minmax(140px, 1fr)", waits: "name" } });
const QUEUE = row.accessor("kind", { header: "Queue", cell: (cell) => <Name plain of={{ is: "job", name: cell.getValue() }} />, meta: { width: "minmax(210px, 1.2fr)", phone: "under", waits: "name" } });
const WHEN = (from: number) => row.accessor((one) => one.bars.join(), { id: "when", header: `${say.clock(from)} to now`, enableSorting: false, cell: ({ row: { original } }) => <MiniBars values={original.bars} bad={original.verdict.still} />, meta: { width: "116px", phone: false, roomy: true, waits: "bar" } });
const VERDICT = row.accessor((one) => one.verdict.says, { id: "verdict", header: "Would it work now", enableSorting: false, cell: ({ row: { original: { verdict } } }) => <span className={verdict.still ? css.lit : css.quiet}>{verdict.says}</span>, meta: { width: "176px", phone: false } });
const RUNS = row.accessor("runs", { header: "Runs", cell: (cell) => say.count(cell.getValue()), meta: { width: "64px", align: "end" } });

/** Runs that gave up, one line for each thing that went wrong. Its runs are in the rail. */
export function Causes({ asked, causes, whole, selected, onSelect, onOpen, empty }: { asked: Asked<unknown>; causes?: Cause[]; /** Of every queue. */ whole: boolean; selected?: string; onSelect?: (id: string) => void; onOpen: (id: string) => void; empty: ReactNode }) {
  const { params: { from } } = useScope();
  const minute = Math.floor(from / 60_000) * 60_000;
  const columns = useMemo((): Columns<Cause> => [ERROR, ...(whole ? [QUEUE] : []), WHEN(minute), VERDICT, RUNS], [whole, minute]);
  return <Table label="Runs that gave up, by error" of={asked} columns={columns} rows={causes} rowId={({ id }) => id} selected={selected} onSelect={onSelect} onOpen={onOpen} empty={empty} />;
}
