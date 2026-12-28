import { useMemo } from "react";
import type { Queue } from "@server/api/queues.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { toOf, whoIs } from "@web/lib/subject.ts";
import { Block, ButtonLink, columnsOf, type Columns, Hole, Jam, Measure, MiniBars, Name, Sheet, StepArea, Table, Tag, usePlan } from "../kit/index.ts";
import { RunButton } from "../shell/act.tsx";
import css from "./queues.module.css";
import { isStuck, stateOf } from "./words.ts";

type Board = { queues: readonly Queue[]; now: number };
/** The most that keep a block of their own. An outage that takes thirty queues is read in a table. */
const [MOST_WRONG, MOST_BUSY] = [6, 4];
/** Its blocks: how many of each, and what the table under them has to say. */
type Plan = { wrong: number; busy: number; rest: boolean; idle: boolean; gaveUp: boolean };
const FIRST: Plan = { wrong: 0, busy: 3, rest: true, idle: true, gaveUp: false };

function sorted({ queues }: Board) {
  const wrong = queues.filter(isStuck).slice(0, MOST_WRONG);
  const busy = queues.filter((queue) => !wrong.includes(queue) && (queue.waiting || queue.running || queue.held)).slice(0, MOST_BUSY);
  // One calm queue alone is a row, not a block as wide as the page.
  const drawn = [...wrong, ...(busy.length > 1 ? busy : [])];
  return { wrong, busy: busy.length > 1 ? busy : [], rest: queues.filter((queue) => !drawn.includes(queue)) };
}
const planOf = ({ wrong, busy, rest }: ReturnType<typeof sorted>): Plan => ({ wrong: wrong.length, busy: busy.length, rest: rest.length > 0, idle: rest.every(({ waiting, running, held }) => !waiting && !running && !held), gaveUp: rest.some(({ gaveUp }) => gaveUp > 0) });

/** What does not move and why, what moves, and the others in a table. Without a board, the same blocks wait: those of last time. `found`: only those that were looked for. */
export function Queues({ board, found = false }: { board?: Board; found?: boolean }) {
  const all = board && sorted(board);
  const plan = usePlan(found ? "jobs found" : "jobs", all && planOf(all), FIRST);
  const { wrong, busy } = plan;
  const wide = (i: number) => (wrong < 2 ? 12 : wrong % 2 && i >= wrong - 3 ? 4 : 6);
  const now = board?.now ?? 0;
  return (
    <Sheet>
      {Array.from({ length: wrong }, (_, i) => <Stuck key={all?.wrong[i]?.id ?? i} queue={all?.wrong[i]} now={now} span={wide(i)} />)}
      {Array.from({ length: busy }, (_, i) => <Busy key={all?.busy[i]?.id ?? i} queue={all?.busy[i]} now={now} span={({ 2: 6, 3: 4, 4: 3 } as const)[busy as 2 | 3 | 4]} />)}
      {plan.rest && <Rest queues={all?.rest} idle={plan.idle} gaveUp={plan.gaveUp} />}
    </Sheet>
  );
}

const titled = (queue: Queue | undefined) => (queue ? { title: queue.id, link: <Go {...toOf({ is: "job", name: queue.id })} /> } : { title: <Hole w={132} /> });

function Stuck({ queue, now, span }: { queue?: Queue; now: number; span: 4 | 6 | 12 }) {
  if (!queue) return (
    <Block span={span} kind="queue" {...titled(queue)} footer={<Hole w={92} as="control" />}>
      <Measure />
      <Jam />
      <StepArea waiting />
    </Block>
  );
  const { blocker, stopped } = queue;
  return (
    <Block
      span={span}
      kind="queue"
      tone="bad"
      {...titled(queue)}
      tag={<Tag>{stateOf(queue, now)}</Tag>}
      footer={
        <>
          {blocker?.run && <RunButton id={blocker.run} about={queue.id} verb="requeue" on={{ job: queue.id, stands: "held" }} kind="primary">Hand over</RunButton>}
          {blocker?.run && <ButtonLink render={<Go {...toOf({ is: "run", id: blocker.run })} />}>Open run</ButtonLink>}
          {blocker?.kind === "worker" && !blocker.run && <ButtonLink render={<Go {...toOf({ is: "worker", name: blocker.name })} />}>Open worker</ButtonLink>}
          {stopped?.run && <ButtonLink render={<Go {...toOf({ is: "run", id: stopped.run })} />}>Open the last run</ButtonLink>}
          {blocker?.host && <ButtonLink render={<Go {...toOf({ is: "provider", name: blocker.host })} />}>{`Open ${blocker.name}`}</ButtonLink>}
        </>
      }
    >
      <Measure value={say.count(queue.waiting)} label={queue.noun || "waiting"} aside={`oldest ${say.since(0, queue.oldest)}`} />
      {blocker && <Jam waiting={queue.waiting} kind={blocker.kind} name={blocker.name} why={blocker.why} opens={whoIs(blocker)} />}
      <StepArea values={queue.trend.waiting} />
    </Block>
  );
}

function Busy({ queue, now, span }: { queue?: Queue; now: number; span: 3 | 4 | 6 }) {
  const state = queue && stateOf(queue, now);
  const { held } = queue ?? {};
  return (
    <Block span={span} kind="queue" {...titled(queue)} tag={state && <Tag tone="quiet">{state}</Tag>}>
      {!queue ? <Measure />
        : held ? <Measure value={say.count(held.runs)} label="waiting" aside={held.runs ? `oldest ${say.since(0, held.oldest)}` : undefined} />
        : <Measure value={say.count(queue.waiting)} label="waiting" aside={state ? undefined : queue.waiting ? say.since(0, queue.oldest) : queue.blocked ? `${say.count(queue.blocked)} blocked` : `${say.count(queue.running)} running`} />}
      <StepArea waiting={!queue} values={held ? queue?.trend.held : queue?.trend.waiting} height={40} />
    </Block>
  );
}

const row = columnsOf<Queue>();
const quietly = (n: number) => (n ? say.count(n) : <span className={css.none}>0</span>);
/** Sixty steps in the width of thirty bars. */
const halved = (values: readonly (number | null)[]) => Array.from({ length: Math.ceil(values.length / 2) }, (_, i) => (values[i * 2] ?? 0) + (values[i * 2 + 1] ?? 0));
const NAME = row.accessor("id", { header: "Queue", cell: ({ row: { original } }) => <Name plain of={{ is: "job", name: original.id }} bad={isStuck(original)} />, meta: { width: "minmax(170px, 1fr)", waits: "name" } });
const WAITING = row.accessor("waiting", { header: "Waiting", cell: (cell) => quietly(cell.getValue()), meta: { width: "100px", align: "end", phone: false } });
const FINISHED = row.accessor("finished", { header: "Finished", cell: (cell) => quietly(cell.getValue()), meta: { width: "90px", align: "end", phone: false } });
const TREND = row.accessor((one) => one.trend.finished.join(), { id: "trend", header: "", enableSorting: false, cell: ({ row: { original } }) => (original.finished > 0 ? <MiniBars values={halved(original.trend.finished)} /> : null), meta: { width: "200px", phone: false, waits: "bar" } });
const GAVE_UP = row.accessor("gaveUp", { header: "Failed for good", cell: (cell) => quietly(cell.getValue()), meta: { width: "130px", align: "end", phone: false } });
const TAKES = row.accessor("usual", { header: "Takes", cell: (cell) => (cell.getValue() ? say.length(cell.getValue()) : ""), meta: { width: "100px", align: "end", phone: false } });
const LAST = row.accessor("lastRun", { header: "Last run", cell: (cell) => (cell.getValue() ? say.ago(cell.getValue()) : <span className={css.none}>Never</span>), meta: { width: "130px", align: "end", phone: "112px" } });

function Rest({ queues, idle, gaveUp }: { queues?: Queue[]; idle: boolean; gaveUp: boolean }) {
  const open = useOpen();
  const columns = useMemo((): Columns<Queue> => [NAME, ...(idle ? [] : [WAITING]), FINISHED, TREND, ...(gaveUp ? [GAVE_UP] : []), TAKES, LAST], [idle, gaveUp]);
  return (
    <Block kind="queue" title={idle ? "Idle" : "Others"} meta={queues && say.count(queues.length)}>
      <Table label={idle ? "Idle queues" : "Other queues"} fit columns={columns} rows={queues} rowId={({ id }) => id} onOpen={(name) => open({ is: "job", name })} isBad={isStuck} empty="" />
    </Block>
  );
}
