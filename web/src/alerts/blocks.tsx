import type { Caught } from "@server/api/alerts.ts";
import { Block, type Columns, columnsOf, Pad, Table } from "../kit/index.ts";
import { useGo } from "../shell/go.tsx";
import css from "./alerts.module.css";
import { dayOf, hourOf, lasts } from "./words.ts";

/** A day and its hour, the hour quieter: the day is what you look for. Today is its hour. */
export const When = ({ at }: { at: number }) => dayOf(at) === dayOf(Date.now()) ? <span>{hourOf(at)}</span> : <span>{dayOf(at)} <span className={css.nobody}>{hourOf(at)}</span></span>;

const row = columnsOf<Caught>();
const BEFORE: Columns<Caught> = [
  row.accessor("from", { header: "When", cell: (cell) => <When at={cell.getValue()} />, meta: { width: "132px" } }),
  row.accessor("did", { header: "What was done", cell: ({ row: { original } }) => original.did || <span className={css.nobody}>Nobody acted</span>, meta: { width: "minmax(0, 1fr)" } }),
  row.accessor((one) => (one.to ?? 0) - one.from, { id: "lasted", header: "Lasted", cell: (cell) => lasts(cell.getValue()), meta: { width: "100px", align: "end", phone: false } }),
];

export function FiredBefore({ caught, some = true }: { /** Undefined while it waits. */ caught: readonly Caught[] | undefined; /** There were some, last time. */ some?: boolean }) {
  const go = useGo();
  return (
    <Block kind="clock" title="Fired before" meta={caught && (caught.length || "never")}>
      {(caught ? caught.length > 0 : some) && <Table fit bare label="Fired before" columns={BEFORE} rows={caught?.toReversed()} most={8} rowId={(one) => String(one.id)} onOpen={(id) => go(`/alerts/incidents/${id}`)} empty="" />}
    </Block>
  );
}

/** Vigie cannot read what the alert watches: its silence says nothing. */
export const Unread = ({ why, isKnownLater }: { /** Left out: it waits. */ why?: string | null; /** Nothing is broken: it waits for a whole window. */ isKnownLater?: boolean }) => <Block kind={isKnownLater ? "clock" : "issue"} tone={isKnownLater ? undefined : "bad"} title={isKnownLater ? "Not known" : "Not checked"}><Pad of="why it is not read">{why && <p>{why}</p>}</Pad></Block>;
