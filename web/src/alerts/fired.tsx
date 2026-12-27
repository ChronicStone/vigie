import type { IncidentRow } from "@server/api/incidents.ts";
import { ago, noun } from "@web/lib/say.ts";
import { Avatar, Block, ButtonLink, type Columns, columnsOf, Hole, Hours, Ident, Measure, MiniBars, Note, Table, Titled } from "../kit/index.ts";
import { Seen } from "../shell/issue-line.tsx";
import { Go, useGo } from "../shell/go.tsx";
import css from "./alerts.module.css";
import { daysOf, type Fired, hoursOf } from "./fired.ts";
import { count, dayOf, hourOf, lasts, times, titleOver } from "./words.ts";

/** As many days as the server says. */
const DAYS = 30;
/** What a row draws of them: the last two weeks. */
const SHORT = 14;

const Last = ({ of: { open, last } }: { of: Fired }) => (open ? <span className={css.now}>{`For ${lasts(Date.now() - open.from)}`}</span> : ago(last));
const alert = columnsOf<Fired>();
export const FIRED: Columns<Fired> = [
  alert.accessor("name", { header: "Alert", cell: ({ row: { original } }) => <Titled kind={original.kind} bad={original.open !== null} title={titleOver(original.name, original.watches)}>{original.mono ? <Ident>{original.watches}</Ident> : <span>{original.watches}</span>}</Titled>, meta: { width: "minmax(190px, 1fr)", phone: "minmax(0, 1fr)", waits: "pair" } }),
  alert.display({ id: "days", header: `${SHORT} days`, cell: ({ row: { original } }) => <MiniBars values={daysOf(original.all, Date.now(), SHORT)} bad={original.open !== null} height={22} />, meta: { width: "96px", phone: "88px", waits: "bar" } }),
  alert.accessor((one) => one.all.length, { id: "times", header: "Times", sortDescFirst: true, cell: (cell) => count(cell.getValue()), meta: { width: "72px", align: "end", phone: false } }),
  alert.accessor("lasted", { header: "In all", sortDescFirst: true, cell: (cell) => lasts(cell.getValue()), meta: { width: "112px", align: "end", phone: false } }),
  alert.accessor("last", { header: "Last", sortDescFirst: true, cell: ({ row: { original } }) => <Last of={original} />, meta: { width: "108px", align: "end", phone: false } }),
];
/** On a phone: how many times over when, as in the list of issues. */
export const FIRED_NARROW: Columns<Fired> = [...FIRED.slice(0, 2), alert.accessor("last", { header: "Last", cell: ({ row: { original: { open, last, all } } }) => (open ? <span className={css.now}>{lasts(Date.now() - open.from)}</span> : <Seen last={last} n={all.length} />), meta: { align: "end", phone: "104px" } })];

/** Which hours of which days it fired in, and how often somebody did something about it. */
export function When({ of }: { of: Fired | undefined }) {
  if (!of) return <Block kind="clock" title={<Hole w={150} />} actions={<Hole w={48} as="control" />}><Measure /><Hours waiting={DAYS} /></Block>;
  const { alert: id, name, kind, all, acted, open } = of;
  const page = <Go to={`/alerts/${id}`} />;
  const days = hoursOf(all, Date.now(), DAYS).map(({ start, hours }) => ({ name: `${dayOf(start)}, ${hours.filter(Boolean).length} h`, hours, start }));
  return (
    <Block kind={open ? "clock" : kind} title={open ? `${DAYS} days` : name} link={open ? undefined : page} actions={open ? undefined : <ButtonLink kind="quiet" render={page}>Open</ButtonLink>}>
      <Measure value={count(all.length)} label={noun(all.length, "time")} aside={acted === 0 ? "nobody acted" : acted === all.length ? "acted on" : `acted on ${count(acted)}`} />
      <Hours days={days} first={dayOf(days[0]!.start)} middle={dayOf(days[DAYS / 2]!.start)} says={`${name} fired ${times(all.length)} in ${DAYS} days`} />
    </Block>
  );
}

const time = columnsOf<IncidentRow>();
const TIMES: Columns<IncidentRow> = [
  time.accessor("from", { header: "Began", cell: (cell) => hourOf(cell.getValue()), meta: { width: "76px" } }),
  time.accessor("did", { header: "What was done", cell: ({ row: { original: { did, who } } }) => did && <span className={css.deed}>{who && <Avatar name={who} />}<span title={did}>{did}</span></span>, meta: { width: "minmax(0, 1fr)" } }),
  time.accessor((one) => (one.to ?? Date.now()) - one.from, { id: "lasted", header: "Lasted", cell: (cell) => lasts(cell.getValue()), meta: { width: "124px", align: "end" } }),
];
const MOST = 100;
/** Every time it fired, day by day. */
export function Times({ of }: { of: Fired | undefined }) {
  const go = useGo();
  const each = Map.groupBy(of?.all ?? [], ({ from }) => dayOf(from));
  const today = dayOf(Date.now());
  const day = ({ from }: IncidentRow) => `${dayOf(from) === today ? "Today" : dayOf(from)} ${count(each.get(dayOf(from))?.length ?? 0)}`;
  return (
    <Block kind="clock" title="Times">
      <Table fit bare label="Times" columns={TIMES} rows={of?.all} most={MOST} group={day} rowId={(one) => String(one.id)} onOpen={(id) => go(`/alerts/incidents/${id}`)} isBad={({ to }) => to === null} empty="" />
      {of && of.all.length > MOST && <Note>{`The latest ${MOST}`}</Note>}
    </Block>
  );
}
