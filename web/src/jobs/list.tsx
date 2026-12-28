import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Cause, RunLine, runTotals, RunState } from "@server/api/runs.ts";
import { runListFn } from "@web/fns/jobs.ts";
import { useScoped } from "@web/lib/api.ts";
import { useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { Bar, Block, Button, Chip, type Columns, columnsOf, Empty, Field, type Figure, Figures, type FigureToCome, Ident, Meter, Name, nameWidth, Segmented, Split, Squares, Table, Unmatched, usePicks, usePlan } from "../kit/index.ts";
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
export function RunFigures({ label, totals, slots, value, onChange }: { label: string; totals?: Totals; slots?: number; value: RunState; onChange: (state: RunState) => void }) {
  if (!totals) return <Figures waiting label={label} figures={TO_COME} value={value} />;
  const { waiting, running, gaveUp, finished, oldest, late, held, behind, trend } = totals;
  const facts: Record<RunState, Omit<Figure, "id" | "label">> = {
    waiting: { value: say.count(waiting, "short"), note: oldest ? `oldest ${say.since(0, oldest)}` : behind.runs ? `${say.count(behind.runs)} switched off` : undefined, tone: late ? "bad" : undefined, trend: trend.waiting },
    running: { value: say.count(running, "short"), note: held ? `${say.count(held)} blocked` : slots ? `of ${say.times(slots, "slot")}` : undefined, trend: trend.running },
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

type Address = { at: RunSearch; step: (patch: RunSearch) => void; set: (patch: RunSearch) => void };
type Props = Address & { /** undefined while they are counted. */ totals?: Totals; /** Only the runs of this queue. */ kind?: string; slots?: number; /** To choose one. Left out on the page of a queue. */ which?: ReactNode; /** The rail while no run is chosen, null for none. Left out, it is the first run. */ around?: ReactNode; /** Where there is no rail it comes over the page, when it is asked for. */ isAround?: boolean; onAround?: (open: boolean) => void };

/** Every run of the period, or of a queue: how many are in each state, those of one, and the one that is read beside them. */
export function Runs({ at, step, set, totals, kind, slots, which, around, isAround = false, onAround }: Props) {
  const plan = usePlan(`runs of ${kind ?? "every queue"}`, totals && { state: firstOf(totals), of: totals.of ?? 0 }, { state: "waiting" as RunState, of: 0 });
  const state = at.s ?? plan.state;
  const [open, setOpen] = useState(false);
  const [first, setFirst] = useState<{ id: string | null; cause?: Cause }>();
  const by = byOf(state, at);
  const slim = useSlim();
  const isCause = by === "grouped";
  const chosen = isCause ? at.cause : at.at;
  const [alone, showsAround] = [around === undefined, around !== undefined && !chosen];
  const back = !alone ? () => { set({ at: undefined, cause: undefined }); setOpen(false); } : undefined;
  // Nobody chose: what is around the queue, or the first of the list once it is known. null: there is none.
  const read = chosen ?? first?.id ?? undefined;
  const rail = showsAround ? around
    : first !== undefined && !(isCause ? first.cause : (chosen ?? first.id)) ? null
    : isCause ? <CauseRail key={first?.cause?.id} cause={first?.cause} kind={kind} q={at.q} onAll={() => step({ by: "newest", cause: first?.cause?.id })} onClose={back} />
    : <RunRail key={read} {...(read ? runOf(read) : undefined)} onClose={back} />;
  return (
    <>
      <RunFigures label={kind ?? "Runs"} totals={totals} slots={slots} value={state} onChange={(next) => { setFirst(undefined); step({ s: next, by: undefined, cause: undefined, at: undefined }); }} />
      <Split label={showsAround ? "Around this queue" : isCause ? "This error" : "This run"} open={showsAround ? isAround : open && chosen !== undefined} onClose={() => (showsAround ? onAround?.(false) : setOpen(false))} rail={rail}>
        <RunsList key={state} state={state} at={at} step={step} of={plan.of} silent={totals && isSilent(totals)} kind={kind} which={which} selected={slim ? undefined : (at.at ?? (alone ? (first?.id ?? undefined) : undefined))} chooses={alone} onFirst={setFirst} onSelect={(id) => { set(isCause ? { cause: id } : { at: id }); setOpen(true); }} />
      </Split>
    </>
  );
}
const byOf = (state: RunState, { by }: RunSearch) => ORDERS[state].find(({ value }) => value === by)?.value ?? ORDERS[state][0].value;

type ListProps = Omit<Address, "set"> & { state: RunState; of: number; /** None ran, waited or failed. */ silent?: boolean; kind?: string; which?: ReactNode; onFirst: (first: { id: string | null; cause?: Cause } | undefined) => void; selected?: string; /** Without a choice, the first one is read. */ chooses: boolean; onSelect: (id: string) => void };
/** The runs in one state, found, ordered, and grouped by what went wrong when they gave up. */
function RunsList({ state, at: search, step, of, silent, kind, which: chooser, onFirst, selected, chooses, onSelect }: ListProps) {
  const [open, slim] = [useOpen(), useSlim()];
  const { params } = useScope();
  const { q = "", cause } = search;
  const by = byOf(state, search);
  const [text, setText] = useTyped(q, "at");
  const wanted = useDeferredValue(text.trim());
  const grouped = by === "grouped";
  const asked = useScoped(runListFn, { state, ...(kind && { kind }), ...(wanted && { q: wanted }), ...(by === "slowest" && { order: "slowest" as const }), ...(!grouped && cause && { cause }) });
  const { data } = asked;
  const rows = data?.rows;
  const here = grouped ? (data?.causes.find(({ id }) => id === cause) ?? (chooses ? data?.causes[0] : undefined)) : undefined;
  const first = grouped ? (data && null) : data && (rows?.[0] ? keyOf(rows[0]) : null);
  useEffect(() => onFirst(first === undefined ? undefined : { id: first, cause: here }), [first, here, onFirst]);
  const told = usePlan(`runs ${state} ${kind ?? ""}`, rows?.length ? toldBy(rows, of, kind) : undefined, TOLD);
  const within = useWithinOf();
  const [now, columns] = [params.to, JSON.stringify(told)];
  const shown = useMemo(() => columnsFor(state, JSON.parse(columns) as Told, { now, queue: !kind, byNext: by === "next", within }), [state, columns, now, kind, by, within]);
  const acts = useCanAct();
  const asks = acts && !grouped ? ASKS[state] : null;
  const picks = usePicks({ rows, rowId: keyOf, able: asks?.able ?? null, named: nameOfRun });
  const { clear } = picks;
  // Another list: what was picked in the last one is not in it.
  useEffect(clear, [clear, wanted, kind, by]);
  const [count, all] = [picks.whole ? (data?.all ?? 0) : picks.picked.size, data?.all ?? 0];
  const which = picks.whole ? { filter: { state: state as "waiting", ...(kind && { kind }), ...(wanted && { q: wanted }), ...(cause && { cause }) } } : { ids: [...picks.picked] };
  const empty = wanted ? <Unmatched text={wanted} onClear={() => setText("")} /> : silent ? <Nothing one="run" part="run" kind="run" /> : <Empty kind="run">{NONE[state]}</Empty>;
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
      {grouped ? <Causes asked={asked} causes={data?.causes} whole={!kind} selected={slim ? undefined : here?.id} onSelect={onSelect} onOpen={(id) => { const issue = data?.causes.find((one) => one.id === id)?.issue; if (issue) open({ is: "issue", id: issue }); }} empty={empty} /> : (
        <Table
          key={`${state} ${by}`}
          label="Runs"
          of={asked}
          columns={shown}
          rows={rows}
          rowId={keyOf}
          picks={picks}
          selected={selected}
          onSelect={onSelect}
          onOpen={(key) => open(runOf(key))}
          isBad={state === "running" ? (one) => one.held || (within(one.kind) > 0 && now - one.at > within(one.kind)) : undefined}
          defaultSort={by === "next" ? { column: "next", desc: false } : state === "running" && by === "newest" ? { column: "ran", desc: false } : undefined}
          empty={empty}
        />
      )}
    </Block>
  );
}
