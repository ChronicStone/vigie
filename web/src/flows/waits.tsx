import type { ProcessFile, StepFile, Waiting } from "@server/api/process-board.ts";
import { useMemo } from "react";
import { processFileFn } from "@web/fns/processes.ts";
import { useScoped } from "@web/lib/api.ts";
import { useBriefs } from "@web/lib/definitions.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { written } from "@web/lib/write.ts";
import { type Asked, Block, ButtonLink, columnsOf, type Columns, Empty, Field, type GroupHead, Ident, Note, State, Table, Tabs, Unmatched, usePlan } from "../kit/index.ts";
import { RunButton, useMay } from "../shell/act.tsx";
import { useTyped } from "../shell/typed.ts";
import { subjectOf } from "./blocks.tsx";
import { amountOf, causeOf, isStuck, lengthOf, longestFirst, plannedAt } from "./seen.ts";

const TOO_MANY = "Too many steps in this period to look for those that began again";
type Which = "stuck" | "waiting" | "finished" | "ended";
/** One of them. `group`: why it is stuck, or the step where it waits. */
type One = { key: string; name: string; customer: string; worth: string; group: string; state?: Waiting["state"]; since: number; late: boolean; /** Of its last try. null: nobody said it. undefined: there was none. */ took: number | null | undefined; trace: string; subject: Subject };
/** Which columns have something to say, so that none is empty. `name`: how many letters, so that it is not cut. `worth`: what the project calls its amount. */
type Told = { name: number; customer: boolean; worth: string; took: boolean; trace: boolean };
const FIRST: Told = { name: 12, customer: true, worth: "", took: true, trace: true };
const longest = (all: readonly string[], most: number) => Math.min(most, Math.ceil(Math.max(0, ...all.map((one) => one.length)) / 4) * 4);
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const SINCE = { stuck: "Last try", waiting: "Since", finished: "Finished", ended: "Ended" };
const row = columnsOf<One>();
const columnsFor = (which: Which, one: string, { name, customer, worth, took, trace }: Told, now: number): Columns<One> => [
  row.accessor("name", { header: one ? upper(one) : "Name", cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: `minmax(${name * 8 + 36}px, 0.8fr)`, phone: "minmax(0, 1fr)", waits: "name" } }),
  ...(customer ? [row.accessor("customer", { header: "Customer", meta: { width: "minmax(170px, 1.2fr)", phone: "under", waits: "name" } })] : []),
  ...(worth ? [row.accessor("worth", { header: worth, enableSorting: false, meta: { width: "104px", align: "end", phone: "80px" } })] : []),
  row.accessor("since", { header: SINCE[which], cell: ({ row: { original: { state, since } } }) => state !== "scheduled" && `${say.day(since, now)} ${say.clock(since)}`, meta: { width: "minmax(130px, 0.8fr)", phone: "118px" } }),
  ...(took ? [row.accessor((it) => it.took ?? -1, { id: "took", header: "Duration", cell: ({ row: { original: { took } } }) => (took === undefined ? "" : say.took(took)), meta: { width: "104px", align: "end", phone: false } })] : []),
  ...(which === "waiting" ? [row.accessor((it) => now - it.since, { id: "for", header: "For", cell: ({ row: { original: { late, state = "waiting", since } } }) => (late ? <State tone="warn">{lengthOf({ state, since }, now)}</State> : lengthOf({ state, since }, now)), meta: { width: "124px", align: "end", phone: false } })] : []),
  ...(trace ? [row.accessor("trace", { header: "Trace", enableSorting: false, cell: ({ row: { original } }) => original.trace && <Ident>{original.trace.slice(0, 8)}</Ident>, meta: { width: "minmax(120px, 0.6fr)", align: "end", phone: false } })] : []),
];
const groupOf = ({ group }: One) => group;

const jobOf = ({ on, kind }: StepFile) => (on ? (on.startsWith("job:") ? on.slice(4) : undefined) : kind);
const holderOf = ({ blocker }: StepFile): Subject | undefined => blocker ? (blocker.kind === "worker" ? { is: "worker", name: blocker.name } : { is: "provider", name: blocker.host ?? blocker.name }) : undefined;

/** What gets them on again: they are handed over to another worker, or else the way to who holds them. */
function Unblock({ step }: { step: StepFile }) {
  const [job, holder] = [jobOf(step), holderOf(step)];
  const mayHand = useMay(["requeue"], step.blocker?.run && job ? { job, stands: "held" } : undefined)?.length === 1;
  if (mayHand) return <RunButton id={step.blocker!.run!} about={step.label} verb="requeue" on={{ job: job!, stands: "held" }} kind="act">Hand over</RunButton>;
  return holder && <ButtonLink kind="act" render={<Go {...toOf(holder)} />}>{holder.is === "worker" ? "Open worker" : "Open provider"}</ButtonLink>;
}

/** Everyone in the flow, or at one step of it: those that are stuck by what holds them, those that wait by their step, and those that are through. */
export function WhoWaits({ flow, asked, file, at, which, onWhich, one, q, onClear }: { flow: string; asked: Asked<unknown>; file?: ProcessFile; at?: string; which?: Which; onWhich: (which: Which) => void; /** "order" */ one: string; q: string; onClear: () => void }) {
  const open = useOpen();
  const [text, setText] = useTyped(q);
  const what = one ? `Find ${/^[aeiou]/.test(one) ? "an" : "a"} ${one}` : "Find one";
  const list = "In this flow";
  const { process, steps, now = 0 } = file ?? {};
  const step = steps?.find(({ kind }) => kind === at);
  const waits = useMemo(() => (step ? [step] : steps)?.flatMap((step) => step.waits.map((wait) => ({ wait, step, cause: causeOf(wait, step) }))), [steps, step]);
  const [stuck, waiting] = [longestFirst(waits?.filter(({ cause }) => cause !== null) ?? []), waits?.filter(({ cause }) => cause === null) ?? []];
  // One that is at two steps is one.
  const here = step ? step.waiting + plannedAt(step) + step.failed : (process?.underWay ?? 0);
  const lost = step ? step.failed + (isStuck(step) ? step.waiting : 0) : (process?.stuck ?? 0);
  const counts = q ? { stuck: stuck.length, waiting: waiting.length, finished: file?.finished.filter(({ ended }) => ended === undefined).length ?? 0, ended: file?.finished.filter(({ ended }) => ended !== undefined).length ?? 0 } : { stuck: lost, waiting: here - lost, finished: step?.through ?? process?.finished ?? 0, ended: process?.ended?.reduce((sum, { count }) => sum + count, 0) ?? 0 };
  const shown = which ?? (["stuck", "waiting", "finished", "ended"] as const).find((tab) => counts[tab] > 0) ?? "stuck";
  // A search finds them all at once. Without one, those that are through are asked for once they are read.
  const isOver = shown === "finished" || shown === "ended";
  const through = useScoped(processFileFn, { id: flow, over: true }, { enabled: isOver && !q && file !== undefined });
  const done = (q ? file : through.data?.things)?.finished.filter(({ ended }) => (ended !== undefined) === (shown === "ended"));
  const things = useMemo(() => [...(waits ?? []).flatMap(({ wait }) => wait.thing ?? []), ...(done ?? []).flatMap(({ thing }) => thing ?? [])], [waits, done]);
  const { of } = useBriefs(things, true);
  const nameOf = ({ name, thing }: Pick<Waiting, "name" | "thing">) => {
    const called = (thing && of(thing)?.name) ?? name;
    // "Order 7821" under a column called Order.
    return one && called.toLowerCase().startsWith(`${one.toLowerCase()} `) ? called.slice(one.length + 1) : called;
  };
  const worthOf = ({ thing }: Pick<Waiting, "thing">) => { const amount = amountOf(thing ? of(thing)?.facts : undefined); return amount ? written(amount.value, amount) : ""; };
  const rows = !process ? undefined : isOver
    ? done?.map((each): One => ({ key: each.key, name: nameOf(each), customer: each.customer, worth: worthOf(each), group: each.ended ?? "", since: each.at, late: false, took: undefined, trace: "", subject: subjectOf(process.id, each) }))
    : (shown === "stuck" ? stuck : waiting).map(({ wait, step, cause }): One => ({ key: `${step.kind} ${wait.key}`, name: nameOf(wait), customer: wait.customer, worth: worthOf(wait), group: cause ?? step.label, state: wait.state, since: (shown === "stuck" && wait.last?.at) || wait.since, late: wait.late, took: wait.last?.took, trace: wait.last?.trace ?? "", subject: subjectOf(process.id, wait) }));
  const told = usePlan(`who waits ${flow} ${shown}`, rows?.length ? { name: Math.max(8, longest(rows.map(({ name }) => name), 24)), customer: rows.some(({ customer }) => customer), worth: things.flatMap((thing) => amountOf(of(thing)?.facts)?.label ?? [])[0] ?? "", took: rows.some(({ took }) => took !== null), trace: rows.some(({ trace }) => trace) } : undefined, FIRST);
  const shape = JSON.stringify(told);
  const columns = useMemo(() => columnsFor(shown, one, JSON.parse(shape) as Told, now), [shown, one, shape, now]);
  const heads: Record<string, GroupHead> = shown === "stuck"
    ? Object.fromEntries([...Map.groupBy(stuck, ({ cause }) => cause!)].map(([cause, those]) => {
      const { step: held, wait } = those[0]!;
      const issue = wait.state === "failed" && wait.last?.issue;
      return [cause, { tone: "bad", count: those.length, act: wait.state !== "failed" ? <Unblock step={held} /> : issue ? <ButtonLink kind="act" render={<Go {...toOf({ is: "issue", id: issue })} />}>Open issue</ButtonLink> : undefined }];
    }))
    : shown === "ended" ? Object.fromEntries((process?.ended ?? []).map(({ as, count }) => [as, { tone: "new", count }]))
    : Object.fromEntries((steps ?? []).map((step) => [step.label, { tone: step.late && !isStuck(step) ? "warn" : "new", count: plannedAt(step) + (isStuck(step) ? 0 : step.waiting), note: step.limit ? `${say.length(step.limit)} allowed` : undefined }]));
  const tabs = [{ value: "stuck", label: "Stuck", count: counts.stuck, isBad: counts.stuck > 0 }, { value: "waiting", label: "Waiting", count: counts.waiting }, { value: "finished", label: "Finished", count: counts.finished }, ...(process?.ended && !step ? [{ value: "ended", label: "Ended", count: counts.ended } as const] : [])] as const;
  const NONE = { stuck: "Nothing is stuck", waiting: "Nothing waits", finished: "None in this period", ended: "None in this period" };
  return (
    <Block list title={list} meta={step && `at ${step.label}`} tabs={<Tabs label={list} waiting={!file} tabs={tabs} value={shown} onChange={onWhich} />} actions={<Field label={what} hideLabel icon="search" type="search" placeholder={what} shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />}>
      <Table low key={shown} label={list} of={isOver && !q ? through : asked} columns={columns} rows={rows} group={shown === "finished" ? undefined : groupOf} heads={heads} rowId={({ key }) => key} defaultSort={shown === "stuck" ? undefined : { column: "since", desc: isOver }} onOpen={(key) => { const found = rows?.find((each) => each.key === key); if (found) open(found.subject); }} empty={q ? <Unmatched text={q} onClear={onClear} /> : <Empty kind="steps">{NONE[shown]}</Empty>} />
      {process?.tooMany && <Note why={TOO_MANY}>Restarts not counted</Note>}
    </Block>
  );
}
