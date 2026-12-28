import type { AlertRow } from "@server/api/alerts.ts";
import { Amount, type Columns, columnsOf, Hole, Ident, Meter, Read, Titled } from "../kit/index.ts";
import { filled, LIMIT_AT, limitSaid, nowSaid } from "../lib/limit.ts";
import css from "./alerts.module.css";
import { titleOver } from "./words.ts";

const row = columnsOf<AlertRow>();
/** It fires or would: its bar and its figure say so. */
type Stood = Pick<AlertRow, "name" | "stands" | "against">;
export const isPast = ({ stands }: Pick<AlertRow, "stands">) => stands === "firing" || stands === "untold";
/** What it is now, how far that has gone, and the limit at the end: read from the left, it is the way to the limit. */
export const STANDING: Columns<AlertRow> = [
  row.accessor("name", { header: "Alert", enableSorting: false, cell: ({ row: { original } }) => <Titled kind={original.kind} bad={isPast(original)} title={<span title={original.name}><Read>{titleOver(original.name, original.only)}</Read></span>}>{original.mono ? <Ident>{original.only}</Ident> : <span>{original.only}</span>}</Titled>, meta: { width: "minmax(226px, 1fr)", phone: "minmax(0, 1fr)", waits: "pair" } }),
  row.display({ id: "now", header: "Now", cell: ({ row: { original } }) => <NowIs of={original} />, meta: { width: "104px", phone: "88px", align: "end" } }),
  row.display({ id: "against", header: "", cell: ({ row: { original } }) => <Against of={original} />, meta: { width: "minmax(66px, 0.7fr)", phone: "72px", waits: "bar" } }),
  row.display({ id: "limit", header: "Limit", cell: ({ row: { original } }) => <Amount>{limitSaid(original.against)}</Amount>, meta: { width: "116px", align: "end", phone: false } }),
];

/** One that was just written is looked at within seconds: its place waits, and nothing says that there is none. */
export function NowIs({ of }: { of: Stood }) {
  if (of.against.why === "waiting") return <Hole w={40} />;
  return <span className={isPast(of) ? css.now : undefined}><Amount>{nowSaid(of.against)}</Amount></span>;
}
export function Against({ of }: { of: Stood }) {
  const { against, name } = of;
  if (against.why === "waiting") return <Hole w="100%" as="bar" />;
  const limit = limitSaid(against);
  return <Meter value={filled(against.spent)} of={1} limit={LIMIT_AT} bad={isPast(of)} label={`${name}: ${nowSaid(against)}${limit && `, limit ${limit}`}`} />;
}
