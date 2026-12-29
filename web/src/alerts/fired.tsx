import { useNow } from "@web/lib/clock.ts";
import { filled, LIMIT_AT, limitSaid, nowSaid } from "@web/lib/limit.ts";
import * as say from "@web/lib/say.ts";
import { Bars, type Columns, columnsOf, Ident, Meter, Read, TwoLines } from "../kit/index.ts";
import css from "./alerts.module.css";
import { daysOf, type Fired } from "./fired.ts";
import { lasts } from "./words.ts";

/** As many days as the server says. */
const DAYS = 30;

const alert = columnsOf<Fired>();
export const FIRED: Columns<Fired> = [alert.accessor("name", { header: "Alert", cell: ({ row: { original } }) => <Row of={original} />, meta: { width: "minmax(0, 1fr)", waits: "pair" } })];
/** What fires now: for how long, its figure, its limit and how far past it. What is over: when it was, on which days and how many times. What held: its limit. */
function Row({ of: { name, open, all, last, watches, mono, limit: most } }: { of: Fired }) {
  const now = useNow();
  if (!all.length) return <TwoLines name={name} figure={<Read>{most ?? ""}</Read>} under={mono ? <Ident>{watches}</Ident> : watches} />;
  if (!open) return <TwoLines name={name} figure={<Read>{say.ago(last)}</Read>} under={<Bars low values={daysOf(all, now, DAYS)} />} aside={say.times(all.length, "time")} />;
  const { against } = open;
  const [figure, limit] = [against ? nowSaid(against) : "", against ? limitSaid(against) : ""];
  const said = <span><span className={css.now}>{figure || "Unusual"}</span>{limit && ` ${against!.unit === "%" && open.unit !== "%" ? "Target" : "Limit"} ${limit}`}</span>;
  return <TwoLines name={name} figure={<Read>{lasts(now - open.from)}</Read>} under={said} aside={against?.spent != null && <span className={css.way}><Meter value={filled(against.spent)} of={1} limit={LIMIT_AT} bad label={`${name}: ${figure}, limit ${limit}`} /></span>} />;
}
