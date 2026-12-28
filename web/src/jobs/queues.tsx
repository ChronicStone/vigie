import { useMemo, useState } from "react";
import type { Queue } from "@server/api/queues.ts";
import * as say from "@web/lib/say.ts";
import { type Asked, Bar, Block, type Columns, columnsOf, Field, type GroupHead, Ident, MiniBars, Read, Squares, Table, Tabs, Unmatched } from "../kit/index.ts";
import css from "./queues.module.css";
import { isStuck } from "./words.ts";

type Board = { queues: readonly Queue[]; now: number };
/** The groups, in the order they stand. */
const GROUPS = ["Blocked", "Late", "Switched off", "Active", "Idle"] as const;
type Group = (typeof GROUPS)[number];
const HEADS: Record<Group, GroupHead> = { Blocked: { tone: "bad" }, Late: { tone: "warn" }, "Switched off": { tone: "quiet" }, Active: { tone: "new" }, Idle: { tone: "quiet", isFolded: true } };
export function groupOf(queue: Queue): Group {
  if (isStuck(queue)) return "Blocked";
  if (queue.held) return "Switched off";
  if (queue.late) return "Late";
  return queue.waiting || queue.running || queue.finished || queue.gaveUp ? "Active" : "Idle";
}
const inOrder = (queues: readonly Queue[]) => queues.toSorted((a, b) => GROUPS.indexOf(groupOf(a)) - GROUPS.indexOf(groupOf(b)));
/** The one that is read until somebody chooses: whichever needs a person. */
export const firstOf = (queues: readonly Queue[]) => inOrder(queues)[0]?.id;

/** As many squares, and as many bars, as the narrow column has room for. */
const [SQUARES, BARS] = [18, 40];
const barsOf = (values: readonly (number | null)[]) => {
  const size = Math.max(1, Math.ceil(values.length / BARS));
  return Array.from({ length: Math.ceil(values.length / size) }, (_, i) => values.slice(i * size, (i + 1) * size).reduce<number>((sum, value) => sum + (value ?? 0), 0));
};
/** What does not go on: how many wait, and since when. */
const waitsOf = (queue: Queue) => (queue.held ? { runs: queue.held.runs, oldest: queue.held.oldest } : isStuck(queue) || queue.late ? { runs: queue.waiting, oldest: queue.oldest } : null);

const row = columnsOf<Queue>();
const COLUMNS: Columns<Queue> = [row.accessor("id", { header: "Queue", cell: ({ row: { original } }) => <Row queue={original} />, meta: { width: "minmax(0, 1fr)", waits: "pair" } })];

/** Its name and how long, over what waits or how it ran. */
function Row({ queue }: { queue: Queue }) {
  const { id, trend, usual, finished, lastRun } = queue;
  const waits = waitsOf(queue);
  const [bad, said] = [isStuck(queue), `${say.count(waits?.runs ?? 0)} waiting`];
  const long = waits ? waits.runs > 0 && say.since(0, waits.oldest) : usual > 0 && say.length(usual);
  return (
    <span className={css.row}>
      <span><Ident>{id}</Ident>{long && <b><Read>{long}</Read></b>}</span>
      {waits
        ? <span><small data-bad={bad || undefined}>{said}</small><Squares of={Array.from({ length: Math.min(waits.runs, SQUARES) }, () => (bad ? "bad" : "held"))} says={said} /></span>
        : <span><MiniBars values={barsOf(trend.finished)} height={12} /><small>{finished ? say.times(finished, "run") : lastRun ? say.ago(lastRun) : "Never ran"}</small></span>}
    </span>
  );
}

const VIEWS = ["All", "Blocked", "Active"] as const;
type View = (typeof VIEWS)[number];

/** Every queue in one narrow column, those that need a person first. `find`: what was typed. */
export function QueueList({ asked, board, selected, find, onFind, onOpen }: { asked: Asked<unknown>; board?: Board; selected?: string; find: string; onFind: (text: string) => void; onOpen: (id: string) => void }) {
  const [view, setView] = useState<View>("All");
  const [text, setText] = useState(find);
  const words = text.trim().toLowerCase();
  const queues = useMemo(() => board && inOrder(board.queues), [board]);
  const rows = queues?.filter((queue) => (view === "All" || groupOf(queue) === view) && queue.id.toLowerCase().includes(words));
  const type = (next: string) => { setText(next); onFind(next.trim()); };
  const countOf = (one: View) => queues?.filter((queue) => one === "All" || groupOf(queue) === one).length;
  // Who looks for a name, or for one kind of queue, sees all of what is found.
  const heads = words || view !== "All" ? { ...HEADS, Idle: { tone: "quiet" as const } } : HEADS;
  return (
    <Block list title="Queues" tabs={<Tabs label="Queues" waiting={!board} tabs={VIEWS.map((value) => ({ value, label: value, count: countOf(value) }))} value={view} onChange={setView} />}>
      <Bar><Field label="Find a queue" hideLabel icon="search" type="search" placeholder="Find a queue" shortcut="/" value={text} onValueChange={type} /></Bar>
      <Table key={`${view} ${words && "found"}`} label="Queues" bare pair of={asked} columns={COLUMNS} rows={rows} rowId={({ id }) => id} group={groupOf} heads={heads} selected={selected} onSelect={onOpen} empty={words ? <Unmatched text={text.trim()} onClear={() => type("")} /> : `No ${view === "All" ? "" : `${view.toLowerCase()} `}queue`} />
    </Block>
  );
}
