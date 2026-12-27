import { useMemo } from "react";
import type { ConsoleResult } from "@server/api/metrics.ts";
import { figure } from "@web/lib/say.ts";
import { type Columns, columnsOf, Recorded, Table } from "../kit/index.ts";
import css from "./answer-rows.module.css";

type Row = { at: string; of: ConsoleResult["rows"][number] };
type Column = ConsoleResult["columns"][number];
const column = columnsOf<Row>();
export const isNumeric = ({ type }: Pick<Column, "type">) => /Int|Float|Decimal/.test(type);
/** The store writes a moment to the billionth of a second: a thousandth is as far as anybody reads. */
const MOMENT = /^(\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3})\d+$/;
const said = (value: unknown, isNumber: boolean) => (value === null || value === undefined ? "null" : typeof value === "object" ? JSON.stringify(value) : isNumber ? figure(Number(value)) : String(value).replace(MOMENT, "$1"));

/** As many as are shown without a window of their own. */
const FEW = 20;
const NOTHING: Pick<ConsoleResult, "rows" | "columns"> = { rows: [], columns: ["at", "name", "value"].map((name) => ({ name, type: name === "value" ? "Float64" : "String" })) };
/** The answer of a statement, as it came. A wide one is moved sideways. */
export function AnswerRows({ of }: { /** undefined: it has not come. */ of: Pick<ConsoleResult, "rows" | "columns"> | undefined }) {
  const { rows, columns } = of ?? NOTHING;
  const all = useMemo(() => rows.map((of, at): Row => ({ at: String(at), of })), [rows]);
  const drawn = useMemo((): Columns<Row> => columns.map((each) => {
    const [{ name }, isNumber] = [each, isNumeric(each)];
    // As wide as what it holds: a time and an id are read whole.
    const longest = [name, ...rows.slice(0, 100).map(({ [name]: value }) => said(value, isNumber))].reduce((most, text) => Math.max(most, text.length * 8.4), 0);
    const width = Math.ceil(Math.min(400, Math.max(72, longest + 28)));
    return column.accessor(({ of }) => (isNumber ? Number(of[name]) : String(of[name] ?? "")), {
      id: name, header: name, meta: { width: `minmax(${width}px, ${width}fr)`, phone: `${width}px`, ...(isNumber && { align: "end" as const }) },
      cell: ({ row: { original: { of } } }) => (isNumber ? said(of[name], true) : <Recorded name={name}>{said(of[name], false)}</Recorded>),
    });
  }), [columns, rows]);
  const lines = <Table label="Rows" fit={rows.length <= FEW} columns={drawn} rows={of && all} rowId={({ at }) => at} empty={null} />;
  return rows.length <= FEW ? lines : <div className={css.long}>{lines}</div>;
}
