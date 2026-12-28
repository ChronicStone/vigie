import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Cause, RunLine, runTotals, RunState } from "@server/api/runs.ts";
import { runListFn } from "@web/fns/jobs.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Asked, Bar, Block, Button, ButtonLink, Chip, type Columns, columnsOf, Empty, Field, type Figure, Figures, type FigureToCome, Ident, Meter, Name, nameWidth, Segmented, Split, Squares, Table, Tabs, Unmatched, usePicks, usePlan } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { useWithinOf } from "@web/lib/known.ts";
import { written } from "@web/lib/write.ts";
import { Nothing } from "../shell/nothing.tsx";
import { useTyped } from "../shell/typed.ts";
import { useCanAct, type Verb } from "../shell/act.tsx";
import { CauseRail, Causes, codeOf } from "./causes.tsx";
import css from "./list.module.css";
import { endedAt, isToday, keyOf, runOf } from "./words.ts";
import { ManyButtons } from "./many.tsx";
import { nameOfRun, RunRail } from "./run.tsx";
import type { RunSearch } from "./search.ts";

type Totals = Awaited<ReturnType<typeof runTotals>>;
const LABELS = [["waiting", "Waiting"], ["running", "Running"], ["failed", "Failed for good"], ["done", "Finished"]] as const;
const TO_COME = LABELS.map(([id, label]): FigureToCome => ({ id, label, trend: true }));
/** The four lists of runs, by how many are in each. Without totals the same four wait. */
function RunFigures({ label, totals, value, onChange }: { label: string; totals?: Totals; value: RunState; onChange: (state: RunState) => void }) {
  if (!totals) return <Figures waiting label={label} figures={TO_COME} value={value} />;
  const { waiting, running, gaveUp, finished, oldest, late, held, behind, trend } = totals;
  const facts: Record<RunState, Omit<Figure, "id" | "label">> = {
    waiting: { value: say.count(waiting, "short"), note: oldest ? `oldest ${say.since(0, oldest)}` : behind.runs ? `${say.count(behind.runs)} switched off` : undefined, tone: late ? "bad" : undefined, trend: trend.waiting },
    running: { value: say.count(running, "short"), note: held ? `${say.count(held)} blocked` : undefined, trend: trend.running },
    failed: { value: say.count(gaveUp), tone: gaveUp ? "bad" : undefined, trend: trend.gaveUp },
    done: { value: say.count(finished), trend: trend.finished },
  };
  return <Figures label={label} figures={LABELS.map(([id, name]) => ({ id, label: name, ...facts[id] }))} value={value} onChange={(next) => onChange(next as RunState)} />;
}
const isSilent = ({ waiting, running, gaveUp, finished }: Totals) => !waiting && !running && !gaveUp && !finished;
/** Opens on what needs a person. */
const firstOf = ({ late, held, gaveUp, waiting }: Totals): RunState => (late || waiting ? "waiting" : gaveUp ? "failed" : held ? "running" : "done");

const ORDERS = {
  waiting: [{ value: "oldest", label: "Oldest" }, { value: "next", label: "Next try" }],
  running: [{ value: "oldest", label: "Oldest" }, { value: "newest", label: "Newest" }],
  failed: [{ value: "grouped", label: "Grouped" }, { value: "newest", label: "Newest" }],
  done: [{ value: "newest", label: "Newest" }, { value: "slowest", label: "Slowest" }],
} as const;
const NONE = { waiting: "Nothing waits", running: "Nothing runs", failed: "No run failed for good", done: "No run finished" } as const;

/** What can be asked for many at once: what the page of each of them offers. Whoever runs is left alone, unless its worker went silent. */
const ASKS: Record<RunState, { verbs: readonly Verb[]; able: (run: RunLine) => boolean } | null> = {
  waiting: { verbs: ["run-now", "cancel"], able: () => true },
  running: { verbs: ["requeue", "cancel"], able: ({ held }) => held },
  failed: { verbs: ["requeue", "ignore"], able: () => true },
  done: null,
};

/** What the rows have to say: a column that would be empty from top to bottom is not there. */
type Told = { /** The width of their names. */ name: number; of: number; /** They all ended today. */ today: boolean; said: boolean; customer: boolean; tries: boolean; next: boolean; worker: boolean; own: { label: string; kind?: string }[] };
const TOLD: Told = { name: 140, of: 0, today: true, said: false, customer: true, tries: false, next: false, worker: true, own: [] };
const toldBy = (rows: readonly RunLine[], of: number, kind?: string): Told => ({
  name: Math.min(200, Math.max(140, ...rows.map((one) => 44 + (nameWidth(one.about || one.id) ?? 0)))),
  of,
  today: rows.every(({ at }) => isToday(at)),
  said: rows.some((one) => one.said),
  customer: rows.some((one) => one.customer !== ""),
  tries: of > 0 && rows.some((one) => one.tries + one.putOff > 0),
  next: rows.some((one) => one.next > 0),
  worker: rows.some((one) => one.worker !== ""),
  // The team's own columns are those of one job. In a list of many they would be holes.
  own: (kind && rows.find((one) => one.columns)?.columns?.map((fact) => ({ label: fact.label, kind: fact.kind }))) || [],
});

const row = columnsOf<RunLine>();
const RUN = (said: boolean, name: number) => row.accessor((one) => one.about || one.id, { id: "run", header: "Run", enableSorting: false, cell: ({ row: { original }, getValue }) => (original.said ? getValue() : <Ident>{getValue()}</Ident>), meta: said ? { width: "minmax(190px, 1fr)", phone: "minmax(140px, 1fr)", waits: "name" } : { width: `minmax(${name}px, 0.5fr)`, phone: "minmax(124px, 1fr)", waits: "name" } });
const NUMBERS = new Set(["number", "money", "duration", "reading"]);
/** A column that the team added to the runs of this job. */
const OWN = (label: string, kind?: string) => row.accessor((one) => { const fact = one.columns?.find((each) => each.label === label); return fact?.hidden ? "Hidden" : written(fact?.value, fact); }, { id: `own ${label}`, header: label, enableSorting: false, meta: { width: "minmax(90px, 0.5fr)", phone: false, ...(NUMBERS.has(kind ?? "") && { align: "end" as const }) } });
const QUEUE = row.accessor("kind", { header: "Queue", cell: (cell) => <Name plain of={{ is: "job", name: cell.getValue() }} />, meta: { width: "minmax(190px, 0.8fr)", phone: false, waits: "name" } });
const CUSTOMER = row.accessor("customer", { header: "Customer", cell: (cell) => cell.getValue(), meta: { width: "minmax(144px, 1fr)", phone: false, waits: "name" } });
const TRIES = (of: number) => row.accessor("tries", { header: "Tries", cell: (cell) => (cell.getValue() ? <Squares isSaid of={Array.from({ length: of }, (_, i) => (i < cell.getValue() ? "bad" : "off"))} says={`${Math.min(cell.getValue(), of)} of ${of}`} /> : <span className={css.none}>{cell.row.original.putOff ? `Put off ${say.count(cell.row.original.putOff)}` : "Not yet"}</span>), meta: { width: `${of * 11 + 80}px`, phone: false } });
const NEXT = (asked: boolean) => row.accessor((one) => one.next || Number.MAX_SAFE_INTEGER, { id: "next", header: "Next try", cell: ({ row: { original } }) => <span className={css.quiet}>{original.next ? say.at(original.next) : ""}</span>, meta: { width: "88px", align: "end", phone: asked ? "88px" : false } });
const WAITED = (now: number) => row.accessor((one) => (one.later ? -1 : now - one.at), { id: "waited", header: "Waiting", cell: ({ row: { original } }) => (original.later ? <span className={css.none}>Not yet</span> : say.since(original.at, now)), meta: { width: "112px", align: "end" } });
const AGAINST = (now: number) => row.accessor((one) => (one.usual ? (now - one.at) / one.usual : 0), { id: "against", header: "Against usual", cell: ({ row: { original: { at, usual, held } } }) => (usual ? <Meter value={now - at} usual={usual} of={usual * 2} bad={held} label={`${say.length(now - at)}, usually ${say.length(usual)}`} /> : null), meta: { width: "200px", phone: false, waits: "bar" } });
const RAN = (now: number) => row.accessor((one) => now - one.at, { id: "ran", header: "Running", cell: (cell) => say.length(cell.getValue()), meta: { width: "112px", align: "end" } });
const WORKER = row.accessor("worker", { header: "Worker", cell: (cell) => <span className={css.quiet}><Ident>{cell.getValue()}</Ident></span>, meta: { width: "minmax(124px, 0.4fr)", phone: false } });
const TOOK = (within: (kind: string) => number) => row.accessor("took", { header: "Took", cell: ({ row: { original } }) => { const most = within(original.kind); return most && original.took > most ? <span className={css.slow} title={`Should take ${say.length(most)} at most`}>{say.length(original.took)}</span> : say.length(original.took); }, meta: { width: "88px", align: "end", phone: false } });
const ENDED = (today: boolean) => row.accessor("at", { header: "Ended", cell: (cell) => <span className={css.quiet}>{endedAt(cell.getValue())}</span>, meta: { width: today ? "104px" : "124px", align: "end", phone: today ? "104px" : "124px" } });

function columnsFor(state: RunState, { name, of, today, said, customer, tries, next, worker, own }: Told, { now, queue, byNext, within }: { now: number; queue: boolean; byNext: boolean; within: (kind: string) => number }): Columns<RunLine> {
  const who = [RUN(said, name), ...own.map(({ label, kind }) => OWN(label, kind)), ...(queue ? [QUEUE] : []), ...(customer ? [CUSTOMER] : [])];
  if (state === "waiting") return [...who, ...(tries ? [TRIES(of)] : []), ...(next || byNext ? [NEXT(byNext)] : []), WAITED(now)];
  if (state === "running") return [...who, AGAINST(now), RAN(now)];
  return [...who, TOOK(within), ...(worker && !own.length ? [WORKER] : []), ENDED(today)];
}

type Asking = { state: RunState; /** Only the runs of this queue. */ kind?: string; q?: string; cause?: string; by: string };
/** The runs in one state, and the columns they have something to say in. */
function useRuns({ state, kind, q = "", cause, by }: Asking, of: number) {
  const grouped = by === "grouped";
  const asked = useScoped(runListFn, { state, ...(kind && { kind }), ...(q && { q }), ...(by === "slowest" && { order: "slowest" as const }), ...(!grouped && cause && { cause }) });
  const rows = asked.data?.rows;
  const told = usePlan(`runs ${state} ${kind ?? ""}`, rows?.length ? toldBy(rows, of, kind) : undefined, TOLD);
  const within = useWithinOf();
  const [now, columns] = [useScope().params.to, JSON.stringify(told)];
  const shown = useMemo(() => columnsFor(state, JSON.parse(columns) as Told, { now, queue: !kind, byNext: by === "next", within }), [state, columns, now, kind, by, within]);
  const isBad = state === "running" ? (one: RunLine) => one.held || (within(one.kind) > 0 && now - one.at > within(one.kind)) : undefined;
  return { asked, rows, causes: asked.data?.causes, all: asked.data?.all ?? 0, columns: shown, isBad };
}
const Without = ({ state }: { state: RunState }) => <Empty kind="run">{NONE[state]}</Empty>;

/** The runs of one queue, under it: a tab for each state, and each run opens its page. All of them, to search, sort or act on, are a page away. */
export function RunsOfQueue({ kind, isChosen, asked, state: chosen, onState }: { kind?: string; isChosen: boolean; asked: Asked<Totals>; state?: RunState; onState: (state: RunState) => void }) {
  const totals = asked.data;
  const plan = usePlan(isChosen ? `runs of ${kind}` : "runs of the first queue", totals && { state: firstOf(totals), of: totals.of ?? 0 }, { state: "waiting" as RunState, of: 0 });
  const state = chosen ?? plan.state;
  const counts = totals && { waiting: totals.waiting, running: totals.running, failed: totals.gaveUp, done: totals.finished };
  const all = (search?: RunSearch) => ({ to: "/jobs/runs", search: { kind, s: state, ...search } });
  return (
    <Block
      list
      title="Runs"
      tabs={<Tabs label="Runs" waiting={!totals} tabs={LABELS.map(([value, label]) => ({ value, label, count: counts?.[value] }))} value={state} onChange={onState} />}
      actions={kind && <ButtonLink render={<Go {...all()} />}>{counts ? `All ${say.count(counts[state], "short")}` : "All"}</ButtonLink>}
    >
      {kind ? <Few key={`${kind} ${state}`} kind={kind} state={state} of={plan.of} onCause={all} /> : <Table label="Runs" columns={columnsFor(state, TOLD, { now: 0, queue: false, byNext: false, within: () => 0 })} rows={undefined} rowId={keyOf} empty="" />}
    </Block>
  );
}

function Few({ kind, state, of, onCause }: { kind: string; state: RunState; of: number; onCause: (search: RunSearch) => { to: string; search: object } }) {
  const [open, go] = [useOpen(), useGo()];
  const { asked, rows, causes, columns, isBad } = useRuns({ state, kind, by: ORDERS[state][0].value }, of);
  if (state !== "failed") return <Table label="Runs" of={asked} columns={columns} rows={rows} rowId={keyOf} onOpen={(key) => open(runOf(key))} isBad={isBad} empty={<Without state={state} />} />;
  return <Causes asked={asked} causes={causes} whole={false} onOpen={(cause) => { const { to, search } = onCause({ cause }); go(to, { ...search }); }} empty={<Without state={state} />} />;
}

type Address = { at: RunSearch; step: (patch: RunSearch) => void; set: (patch: RunSearch) => void };
type Props = Address & { /** undefined while they are counted. */ totals?: Totals; /** Only the runs of this queue. */ kind?: string; /** To choose one. */ which: ReactNode };

/** Every run of the period, or of a queue: how many are in each state, those of one, and the one that is read beside them. */
export function Runs({ at, step, set, totals, kind, which }: Props) {
  const plan = usePlan(`runs of ${kind ?? "every queue"}`, totals && { state: firstOf(totals), of: totals.of ?? 0 }, { state: "waiting" as RunState, of: 0 });
  const state = at.s ?? plan.state;
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState<{ id: string | null; cause?: Cause }>();
  const by = byOf(state, at);
  const slim = useSlim();
  const isCause = by === "grouped";
  const chosen = isCause ? at.cause : at.at;
  // Nobody chose: the first of the list, once it is known. null: there is none.
  const read = chosen ?? first?.id ?? undefined;
  const rail = first !== undefined && !(isCause ? first.cause : (chosen ?? first.id)) ? null
    : isCause ? <CauseRail key={first?.cause?.id} cause={first?.cause} kind={kind} q={at.q} onAll={() => step({ by: "newest", cause: first?.cause?.id })} />
    : <RunRail key={read} {...(read ? runOf(read) : undefined)} />;
  return (
    <>
      <RunFigures label={kind ?? "Runs"} totals={totals} value={state} onChange={(next) => { setFirst(undefined); step({ s: next, by: undefined, cause: undefined, at: undefined }); }} />
      <Split label={isCause ? "This error" : "This run"} open={open && chosen !== undefined} onClose={() => setOpen(false)} rail={rail}>
        <RunsList key={state} state={state} at={at} step={step} of={plan.of} silent={totals && isSilent(totals)} kind={kind} which={which} selected={slim ? undefined : (at.at ?? first?.id ?? undefined)} onFirst={setFirst} onSelect={(id) => { set(isCause ? { cause: id } : { at: id }); setOpen(true); }} />
      </Split>
    </>
  );
}
const byOf = (state: RunState, { by }: RunSearch) => ORDERS[state].find(({ value }) => value === by)?.value ?? ORDERS[state][0].value;

type ListProps = Omit<Address, "set"> & { state: RunState; of: number; /** None ran, waited or failed. */ silent?: boolean; kind?: string; which?: ReactNode; /** Without a choice, the first one is read. */ onFirst: (first: { id: string | null; cause?: Cause } | undefined) => void; selected?: string; onSelect: (id: string) => void };
/** The runs in one state, found, ordered, and grouped by what went wrong when they gave up. */
function RunsList({ state, at: search, step, of, silent, kind, which: chooser, onFirst, selected, onSelect }: ListProps) {
  const [open, slim] = [useOpen(), useSlim()];
  const { q = "", cause } = search;
  const by = byOf(state, search);
  const [text, setText] = useTyped(q, "at");
  const wanted = useDeferredValue(text.trim());
  const grouped = by === "grouped";
  const { asked, rows, causes, all, columns, isBad } = useRuns({ state, kind, q: wanted, cause, by }, of);
  const here = grouped ? (causes?.find(({ id }) => id === cause) ?? causes?.[0]) : undefined;
  const first = grouped ? (causes && null) : rows && (rows[0] ? keyOf(rows[0]) : null);
  useEffect(() => onFirst(first === undefined ? undefined : { id: first, cause: here }), [first, here, onFirst]);
  const acts = useCanAct();
  const asks = acts && !grouped ? ASKS[state] : null;
  const picks = usePicks({ rows, rowId: keyOf, able: asks?.able ?? null, named: nameOfRun });
  const { clear } = picks;
  // Another list: what was picked in the last one is not in it.
  useEffect(clear, [clear, wanted, kind, by]);
  const count = picks.whole ? all : picks.picked.size;
  const which = picks.whole ? { filter: { state: state as "waiting", ...(kind && { kind }), ...(wanted && { q: wanted }), ...(cause && { cause }) } } : { ids: [...picks.picked] };
  const empty = wanted ? <Unmatched text={wanted} onClear={() => setText("")} /> : silent ? <Nothing one="run" part="run" kind="run" /> : <Without state={state} />;
  return (
    <Block list title="Runs">
      {asks && picks.picked.size > 0 ? (
        <Bar end={<><Button kind="quiet" onClick={clear}>Clear</Button><ManyButtons main="last" verbs={asks.verbs} which={which} onDone={clear} /></>}>
          <span className={css.count} role="status">{`${say.count(count)} picked`}</span>
          {picks.everyShown && !picks.whole && all > picks.picked.size && state !== "running" && <Button onClick={picks.pickWhole}>{`All ${say.count(all)} that match`}</Button>}
        </Bar>
      ) : (
        <Bar end={<Segmented label="Order" value={by as string} onChange={(next) => step({ by: next === ORDERS[state][0].value ? undefined : (next as RunSearch["by"]), cause: undefined, at: undefined })} options={ORDERS[state]} />}>
          <Field label="Find a run, a customer, an error" hideLabel icon="search" type="search" placeholder="Find a run, a customer, an error" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
          {chooser}
          {!grouped && cause && <Chip onRemove={() => step({ cause: undefined, at: undefined })}>{codeOf(cause)}</Chip>}
        </Bar>
      )}
      {grouped ? <Causes asked={asked} causes={causes} whole={!kind} selected={slim ? undefined : here?.id} onSelect={onSelect} onOpen={(id) => { const issue = causes?.find((one) => one.id === id)?.issue; if (issue) open({ is: "issue", id: issue }); }} empty={empty} /> : (
        <Table
          key={`${state} ${by}`}
          label="Runs"
          of={asked}
          columns={columns}
          rows={rows}
          rowId={keyOf}
          picks={picks}
          selected={selected}
          onSelect={onSelect}
          onOpen={(key) => open(runOf(key))}
          isBad={isBad}
          defaultSort={by === "next" ? { column: "next", desc: false } : state === "running" && by === "newest" ? { column: "ran", desc: false } : undefined}
          empty={empty}
        />
      )}
    </Block>
  );
}
