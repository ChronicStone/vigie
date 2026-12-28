import type { IncidentRow } from "@server/api/incidents.ts";
import * as say from "@web/lib/say.ts";
import { Avatar, Block, type Columns, columnsOf, Hours, Measure, MiniBars, Note, Read, type Span, Table, TwoLines } from "../kit/index.ts";
import { useGo } from "../shell/go.tsx";
import css from "./alerts.module.css";
import { When as At } from "./blocks.tsx";
import { daysOf, type Fired, hoursOf } from "./fired.ts";
import { count, dayOf, lasts, shown, times } from "./words.ts";

/** As many days as the server says. */
const DAYS = 30;
/** Beside words there is room for the last two weeks. */
const SHORT = 14;

const alert = columnsOf<Fired>();
export const FIRED: Columns<Fired> = [alert.accessor("name", { header: "Alert", cell: ({ row: { original } }) => <Row of={original} />, meta: { width: "minmax(0, 1fr)", waits: "pair" } })];
/** What fires now: for how long, and its figure against its limit. What is over: when it was, on which days and how many times. */
function Row({ of: { name, open, all, last } }: { of: Fired }) {
  const days = (many: number) => <MiniBars values={daysOf(all, Date.now(), many)} bad={open !== null} height={12} />;
  if (!open) return <TwoLines name={name} figure={<Read>{say.ago(last)}</Read>} under={days(DAYS)} aside={say.times(all.length, "time")} />;
  const { value, line, under, unit } = open;
  // What it counts is said once, with the value.
  const limit = line === null ? "" : `${under ? "under" : "over"} ${shown(line, unit.startsWith("%") ? "%" : unit)}`;
  return <TwoLines name={name} figure={<Read>{lasts(Date.now() - open.from)}</Read>} bad under={[value !== null && shown(value, unit), limit].filter(Boolean).join(", ") || "Unusual"} aside={days(SHORT)} />;
}

/** Which hours of which days it fired in, and how often somebody did something about it. */
export function When({ of, span }: { of: Fired | undefined; span?: Span }) {
  if (!of) return <Block span={span} kind="clock" title={`${DAYS} days`}><Measure /><Hours waiting={DAYS} /></Block>;
  const { name, all, acted } = of;
  const days = hoursOf(all, Date.now(), DAYS).map(({ start, hours }) => ({ name: `${dayOf(start)}, ${hours.filter(Boolean).length} h`, hours, start }));
  return (
    <Block span={span} kind="clock" title={`${DAYS} days`}>
      <Measure value={count(all.length)} label={say.noun(all.length, "time")} aside={acted === 0 ? "nobody acted" : acted === all.length ? "acted on" : `acted on ${count(acted)}`} />
      <Hours days={days} first={dayOf(days[0]!.start)} middle={dayOf(days[DAYS / 2]!.start)} says={`${name} fired ${times(all.length)} in ${DAYS} days`} />
    </Block>
  );
}

const time = columnsOf<IncidentRow>();
const TIMES: Columns<IncidentRow> = [
  time.accessor("from", { header: "Began", cell: (cell) => <At at={cell.getValue()} />, meta: { width: "132px" } }),
  time.accessor("did", { header: "What was done", cell: ({ row: { original: { did, who } } }) => did && <span className={css.deed}>{who && <Avatar name={who} />}<span title={did}>{did}</span></span>, meta: { width: "minmax(0, 1fr)" } }),
  time.accessor((one) => (one.to ?? Date.now()) - one.from, { id: "lasted", header: "Lasted", cell: (cell) => lasts(cell.getValue()), meta: { width: "124px", align: "end" } }),
];
const MOST = 100;
/** Every time it fired, the latest first. */
export function Times({ of }: { of: Fired | undefined }) {
  const go = useGo();
  return (
    <Block kind="clock" title="Times" meta={of && count(of.all.length)}>
      <Table fit bare label="Times" columns={TIMES} rows={of?.all} most={MOST} rowId={(one) => String(one.id)} onOpen={(id) => go(`/alerts/incidents/${id}`)} isBad={({ to }) => to === null} empty="" />
      {of && of.all.length > MOST && <Note>{`The latest ${MOST}`}</Note>}
    </Block>
  );
}
