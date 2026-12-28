import type { CustomerRow } from "@server/api/customers.ts";
import * as say from "@web/lib/say.ts";
import { type Columns, columnsOf } from "../kit/index.ts";
import { isFine, type Period, periodOf, Presence } from "./day.tsx";
import { troubleOf } from "./words.ts";

const row = columnsOf<CustomerRow>();
/** Who they are, when they were there, and when they were last seen. What is wrong for them is a cell of their row, and its words where all of them are in trouble. */
export const columnsFor = (period: Period, isTrouble: boolean): Columns<CustomerRow> => [
  row.accessor("name", { header: "Customer", enableSorting: false, meta: { width: "minmax(0, 1fr)", waits: "name" } }),
  isTrouble
    ? row.accessor((one) => (one.trouble ? troubleOf(one.trouble, period[1]) : ""), { id: "trouble", header: "Trouble", enableSorting: false, meta: { width: "minmax(0, 1.4fr)", waits: "name" } })
    : row.accessor("visits", { id: "when", header: periodOf(period), enableSorting: false, cell: ({ row: { original: { visits, marks } } }) => <Presence visits={visits} marks={marks} period={period} />, meta: { width: isFine(period) ? "160px" : "104px", align: "end", phone: "108px", waits: "bar" } }),
  row.accessor("seen", { header: "Seen", enableSorting: false, cell: ({ row: { original: { isHere, seen } } }) => (isHere ? "Now" : say.at(seen)), meta: { width: "72px", align: "end" } }),
];
