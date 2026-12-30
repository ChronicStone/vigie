import { useMemo, useState } from "react";
import type { Queue } from "@server/api/queues.ts";
import { queuesLastFn } from "@web/fns/jobs.ts";
import { useFn } from "@web/lib/api.ts";
import { narrowed } from "@web/lib/bars.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Asked, Bar, Bars, Block, type Columns, columnsOf, Field, type GroupHead, Hole, Ident, Read, Squares, Table, Tabs, TwoLines, Unmatched } from "../kit/index.ts";
import { since } from "../shell/nothing.tsx";
import type { QueueSearch } from "./search.ts";
import { isStuck } from "./words.ts";

type Board = { queues: readonly Queue[]; now: number };
/** The groups, in the order they stand. */
const GROUPS = ["Blocked", "Late", "Switched off", "Active", "Idle"] as const;
type Group = (typeof GROUPS)[number];
const HEADS: Record<Group, GroupHead> = { Blocked: { tone: "bad" }, Late: { tone: "warn" }, "Switched off": { tone: "quiet" }, Active: { tone: "new" }, Idle: { tone: "quiet", isFolded: true } };
function groupOf(queue: Queue): Group {
  if (isStuck(queue)) return "Blocked";
  if (queue.held) return "Switched off";
  if (queue.late) return "Late";
  return queue.waiting || queue.running || queue.finished || queue.gaveUp || queue.refused ? "Active" : "Idle";
}
const inOrder = (queues: readonly Queue[]) => queues.toSorted((a, b) => GROUPS.indexOf(groupOf(a)) - GROUPS.indexOf(groupOf(b)));
/** The one that is read until somebody chooses: whichever needs a person. */
export const firstOf = (queues: readonly Queue[]) => inOrder(queues)[0]?.id;

/** As many as the narrow column has room for. */
const SQUARES = 18;
/** What does not go on: how many, and since when. */
const waitsOf = (queue: Queue) => (queue.held ? { runs: queue.held.runs, oldest: queue.held.oldest, says: "waiting" } : isStuck(queue) || queue.late ? queue.jam : null);

const row = columnsOf<Queue>();
/** `last`: when each last ran, whatever the period. Undefined while it comes, null when nothing says it. */
const columnsFor = (last: Record<string, number> | null | undefined): Columns<Queue> => [row.accessor("id", { header: "Queue", cell: ({ row: { original } }) => <Row queue={original} last={last && (last[original.id] ?? 0)} />, meta: { width: "minmax(0, 1fr)", waits: "pair" } })];

/** Its name and how long, over what waits or how it ran. */
function Row({ queue, last }: { queue: Queue; last: number | null | undefined }) {
  const { id, trend, usual, finished, lastRun } = queue;
  const waits = waitsOf(queue);
  const [bad, said] = [isStuck(queue), `${say.count(waits?.runs ?? 0)} ${waits?.says ?? "waiting"}`];
  const long = waits ? waits.runs > 0 && say.since(0, waits.oldest) : usual > 0 && say.length(usual);
  const common = { name: <Ident>{id}</Ident>, figure: long && <Read>{long}</Read> };
  if (waits) return <TwoLines {...common} bad={bad} under={said} aside={<Squares of={Array.from({ length: Math.min(waits.runs, SQUARES) }, () => (bad ? "bad" : "held"))} says={said} />} />;
  return <TwoLines {...common} under={<Bars low values={narrowed(trend.finished, 60)} />} aside={finished ? say.times(finished, "run") : lastRun ? say.ago(lastRun) : last === undefined ? <Hole w={72} /> : last ? `last ran ${since(last)}` : last === 0 && "not in 30 days"} />;
}

const VIEWS = ["All", "Blocked", "Active"] as const;
type View = (typeof VIEWS)[number];
const viewOf = (at: QueueSearch["view"]) => VIEWS.find((view) => view.toLowerCase() === at) ?? "All";

/** Every queue in one narrow column, those that need a person first. `find`: what was typed. */
export function QueueList({ asked, board, selected, view: at, onView, find, onFind, onOpen }: { asked: Asked<unknown>; board?: Board; selected?: string; view: QueueSearch["view"]; onView: (view: QueueSearch["view"]) => void; find: string; onFind: (text: string) => void; onOpen: (id: string) => void }) {
  const view = viewOf(at);
  const [text, setText] = useState(find);
  const words = text.trim().toLowerCase();
  const queues = useMemo(() => board && inOrder(board.queues), [board]);
  const rows = queues?.filter((queue) => (view === "All" || groupOf(queue) === view) && queue.id.toLowerCase().includes(words));
  const last = useFn(queuesLastFn, { env: useScope().env }, { enabled: queues?.some((queue) => !queue.lastRun && !waitsOf(queue)) ?? false, refetchInterval: false });
  const lasts = last.isError ? null : last.data;
  const columns = useMemo(() => columnsFor(lasts), [lasts]);
  const type = (next: string) => { setText(next); onFind(next.trim()); };
  const countOf = (one: View) => queues?.filter((queue) => one === "All" || groupOf(queue) === one).length;
  // Who looks for a name, or for one kind of queue, sees all of what is found. Nor is there anything to fold for when nothing runs.
  const heads = words || view !== "All" || rows?.every((queue) => groupOf(queue) === "Idle") ? { ...HEADS, Idle: { tone: "quiet" as const } } : HEADS;
  return (
    <Block list title="Queues" tabs={<Tabs label="Queues" waiting={!board} tabs={VIEWS.map((value) => ({ value, label: value, count: countOf(value), isBad: value === "Blocked" }))} value={view} onChange={(next) => onView(next === "All" ? undefined : (next.toLowerCase() as QueueSearch["view"]))} />}>
      <Bar><Field label="Find a queue" hideLabel icon="search" type="search" placeholder="Find a queue" shortcut="/" value={text} onValueChange={type} /></Bar>
      <Table key={`${view} ${words && "found"}`} label="Queues" bare pair tall of={asked} columns={columns} rows={rows} rowId={({ id }) => id} group={groupOf} heads={heads} selected={selected} onSelect={onOpen} empty={words ? <Unmatched text={text.trim()} onClear={() => type("")} /> : `No ${view === "All" ? "" : `${view.toLowerCase()} `}queue`} />
    </Block>
  );
}
