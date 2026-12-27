import { clock, count, since } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Answer, Block, ButtonLink, columnsOf, Named, Table, useCursor, type Asked, type Columns } from "../kit/index.ts";
import { Go, useGo } from "../shell/go.tsx";
import { nameOf, type Queues } from "./charts.tsx";
import css from "./home.module.css";

type Waits = { id: string; name: string; oldest: number; waiting: number; late: boolean };

const row = columnsOf<Waits>();
const COLUMNS: Columns<Waits> = [
  row.accessor("name", { header: "Queue", enableSorting: false, cell: ({ row: { original } }) => <Named kind="queue" bad={original.late}>{original.name}</Named>, meta: { width: "minmax(140px, 1fr)" } }),
  row.accessor("oldest", { header: "Oldest", enableSorting: false, cell: ({ row: { original } }) => <span className={original.late ? undefined : css.quiet}><Amount>{since(0, original.oldest)}</Amount></span>, meta: { width: "104px", align: "end", phone: "96px" } }),
  row.accessor("waiting", { header: "Jobs", enableSorting: false, cell: ({ row: { original } }) => <span className={original.late ? undefined : css.quiet}>{count(original.waiting, "short")}</span>, meta: { width: "64px", align: "end" } }),
];
const MOST = 5;

/** The queues now, or at the moment a cursor reads. */
export function Waiting({ of }: { of: Asked<Queues> }) {
  const { data } = of;
  const go = useGo();
  const cursor = useCursor();
  const slot = cursor === null || !data ? null : Math.floor((cursor - data.start) / data.step);
  const rows = data?.queues.map(({ queue, now, waiting, oldest }): Waits => {
    const read = slot === null ? now : { waiting: waiting[slot] ?? 0, oldest: oldest[slot] ?? 0 };
    return { id: queue, name: nameOf(queue), ...read, late: read.oldest >= data.lateAfter };
  });
  const table = <Table fit most={MOST} label="Queues" columns={COLUMNS} rows={rows} rowId={(one) => one.id} onOpen={(queue) => go(queue ? toOf({ is: "job", name: queue }).to : "/jobs")} empty="No queue reports" />;
  return (
    <Block span={4} names kind="queue" title={cursor === null ? "Waiting now" : `Waiting at ${clock(cursor)}`} actions={<ButtonLink kind="quiet" render={<Go to="/jobs" />}>Queues</ButtonLink>}>
      <Answer of={of} waiting={table}>{() => table}</Answer>
    </Block>
  );
}
