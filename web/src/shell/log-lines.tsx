import * as say from "@web/lib/say.ts";
import { useGo } from "@web/lib/go.tsx";
import { columnsOf, type Columns, Level, LogLine, Table } from "../kit/index.ts";

export type LoggedLine = { id: string; t: number; level: string; body: string };
const line = columnsOf<LoggedLine>();
const COLUMNS: Columns<LoggedLine> = [
  line.accessor("t", { header: "Time", cell: (cell) => <time>{say.clock(cell.getValue(), "second")}</time>, meta: { width: "104px", waits: "word" } }),
  line.accessor("level", { header: "Level", cell: (cell) => <Level>{cell.getValue()}</Level>, meta: { width: "64px", phone: false } }),
  line.accessor("body", { header: "Line", cell: (cell) => <LogLine>{cell.getValue()}</LogLine>, meta: { width: "minmax(0, 1fr)", waits: "name" } }),
];
const idOf = ({ id }: LoggedLine) => id;

/** What a trace said, a few lines of it, in a block. Pressed, one opens in Logs among the others of its trace. */
export function LogLines({ lines, trace }: { /** Left out while they are to come. */ lines?: LoggedLine[]; trace?: string }) {
  const go = useGo();
  return <Table label="Lines of a trace" dense bare fit columns={COLUMNS} rows={lines} rowId={idOf} isBad={({ level }) => level === "error" || (level === "warn" && "warn")} onOpen={(id) => go("/logs", { q: `trace:${trace}`, event: id })} empty="No line" />;
}
