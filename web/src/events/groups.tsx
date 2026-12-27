import type { ReactNode } from "react";
import type { EventGroup, EventGroups } from "@server/api/events.ts";
import { eventGroupsFn } from "@web/fns/events.ts";
import { useFn } from "@web/lib/api.ts";
import * as say from "@web/lib/say.ts";
import { type Columns, columnsOf, Meter, Recorded, Table, usePlan } from "../kit/index.ts";
import { amount, isTime, labelOf, valueSaid } from "./words.ts";

const at = columnsOf<EventGroup>();
const idOf = ({ values }: EventGroup) => values.join(" ");
type Counted = Pick<EventGroups, "main" | "limit">;

/** One line for each value of a field, or for each pair of two. A limit in the search is counted in each of them. */
export function Groups({ by, asked, empty, onOpen }: { by: readonly string[]; asked: { env: string; from: number; to: number; services?: string; q: string }; empty: ReactNode; onOpen: (values: readonly string[]) => void }) {
  const found = useFn(eventGroupsFn, { ...asked, by: [...by] }, { refetchInterval: false });
  const { data } = found;
  const { main, limit } = usePlan<Counted>("event groups", data && { main: data.main, limit: data.limit }, { main: null, limit: null });
  // Its first order depends on what is counted, which the answer says.
  return <Table key={`${main} ${limit}`} of={found} label="Groups" columns={columnsFor(by, { main, limit })} rows={data?.rows} rowId={idOf} onOpen={(id) => { const row = data?.rows.find((one) => idOf(one) === id); if (row) onOpen(row.values); }} defaultSort={{ column: limit ? "over" : main ? "most" : "events", desc: true }} empty={empty} />;
}

function columnsFor(by: readonly string[], { main, limit }: Counted): Columns<EventGroup> {
  const [, field = "", least = ""] = /^(.+?)>=?(.+)$/.exec(limit ?? "") ?? [];
  const figure = (id: "half" | "most", header: string) => at.accessor((row) => row[id] ?? -1, { id, header, meta: { width: "124px", align: "end", phone: id === "most" && !limit && "96px" }, cell: ({ row: { original } }) => (original[id] === null ? "" : amount(main!, original[id])) });
  return [
    ...by.map((name, i) => at.accessor((row) => row.values[i] ?? "", { id: name, header: labelOf(name), meta: { width: "minmax(140px, 1fr)", phone: "minmax(0, 1fr)", waits: "name" }, cell: (cell) => (cell.getValue() ? <Recorded name={name}>{valueSaid(name, cell.getValue())}</Recorded> : "none") })),
    at.accessor("events", { header: "Events", meta: { width: "104px", align: "end", phone: limit ? false : "72px" }, cell: (cell) => say.count(cell.getValue()) }),
    ...(limit ? [
      at.accessor((row) => row.over / Math.max(1, row.events), { id: "part", header: "", enableSorting: false, meta: { width: "minmax(120px, 1fr)", phone: false, waits: "bar" }, cell: ({ row: { original: row } }) => <Meter value={row.over} of={Math.max(1, row.events)} bad={row.over > 0} label={`${say.count(row.over)} of ${say.count(row.events)}`} /> }),
      at.accessor("over", { header: `Over ${amount(field, Number(least))}`, meta: { width: "136px", align: "end", phone: "120px" }, cell: (cell) => say.count(cell.getValue()) }),
      at.accessor((row) => row.over / Math.max(1, row.events), { id: "share", header: "Share", meta: { width: "84px", align: "end", phone: "64px" }, cell: (cell) => say.share(cell.getValue()) }),
    ] : []),
    ...(main ? [...(limit ? [] : [figure("half", "Median")]), figure("most", isTime(main) ? "Slowest 5%" : "Highest 5%")] : []),
  ];
}
