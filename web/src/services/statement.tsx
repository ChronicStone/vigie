import type { StatementFault, StatementRow } from "@server/api/statements.ts";
import { count, figure, length, rate, share } from "@web/lib/say.ts";
import type { Subject } from "@web/lib/subject.ts";
import { columnsOf, Meter, Name, Tag, type Columns } from "../kit/index.ts";
import { ran } from "./said.ts";
import { shortSql, sqlWithin } from "./sql.ts";

export const queryOf = ({ hash, statement }: Pick<StatementRow, "hash" | "statement">) => ({ is: "query", hash, name: shortSql(statement) }) satisfies Subject;

function said(fault: StatementFault) {
  switch (fault.kind) {
    case "failing": return `${count(fault.n)} failed`;
    case "queries": return `${count(fault.n)} times`;
    case "slower": return `${figure(fault.times, "x")} slower`;
    case "stuck": return `Up to ${length(fault.took)}`;
  }
}
/** Slow and stuck are words. Red is for what is broken now. */
export const statementWrong = (fault: StatementFault | null) => fault?.kind === "failing" || fault?.kind === "queries";
/** `within`: where there is room, what it repeats in: "31 times in one request". */
export const StatementTag = ({ fault, within }: { fault: StatementFault | null; within?: "request" | "run" }) => (fault ? <Tag tone={statementWrong(fault) ? "bad" : "quiet"}>{fault.kind === "queries" && within ? `${said(fault)} in one ${within}` : said(fault)}</Tag> : null);

/** How much of a statement its row has room for, on its own and beside a tag. */
const LETTERS = { row: 47, tagged: 38, phone: 24 };
const one = columnsOf<StatementRow>();
/** On a phone there is room for one figure. `faults`: this list is about what is wrong, so a fault takes its place. "under": every row has a second line, with its fault and how often it runs. */
export const statementColumns = (top: number, narrow = false, faults: boolean | "under" = false): Columns<StatementRow> => [
  one.accessor("statement", { header: "Query", enableSorting: false, cell: ({ row: { original } }) => <Name of={{ ...queryOf(original), name: sqlWithin(original.statement, narrow ? LETTERS.phone : original.fault ? LETTERS.tagged : LETTERS.row) }} plain bare after={original.fault && !narrow ? <StatementTag fault={original.fault} /> : undefined} />, meta: { width: "minmax(240px, 1fr)", phone: "minmax(180px, 1fr)" } }),
  one.accessor("perMinute", { header: "Calls/min", cell: (cell) => rate(cell.getValue()), meta: { width: "80px", align: "end", phone: false } }),
  ...(narrow && faults === "under" ? [one.display({ id: "under", header: "", cell: ({ row: { original: { fault, perMinute } } }) => <>{fault && <><StatementTag fault={fault} /> </>}{`${rate(perMinute)} /min`}</>, meta: { width: "1fr", phone: "under", quiet: true, waits: "word" } })] : []),
  ...(narrow && faults === true ? [one.display({ id: "wrong", header: "", cell: ({ row: { original: { fault, each } } }) => (fault ? <StatementTag fault={fault} /> : ran(each)), meta: { align: "end", phone: "128px" } })] : []),
  one.accessor("each", { header: "Avg", cell: (cell) => ran(cell.getValue()), meta: { width: "80px", align: "end", phone: faults === true ? false : "84px" } }),
  one.accessor((each) => each.share, { id: "part", header: "", enableSorting: false, cell: (cell) => <Meter value={cell.getValue()} of={top || 1} label="Share of the time of the database" />, meta: { width: "104px", phone: false, spare: true, waits: "bar" } }),
  one.accessor("share", { header: "DB time", cell: (cell) => <strong>{share(cell.getValue())}</strong>, meta: { width: "76px", align: "end", phone: false } }),
];
