import { useDeferredValue, useEffect, useState, type ReactNode } from "react";
import type { Cause, RunLine, RunState } from "@server/api/runs.ts";
import { runListFn } from "@web/fns/jobs.ts";
import { useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { Bar, Block, Button, Chip, Field, type Figure, Figures, type FigureToCome, Segmented, Split, Table, Unmatched, usePicks, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { useCanAct, type Verb } from "../shell/act.tsx";
import { useBefore } from "../shell/before.ts";
import { Nothing } from "../shell/nothing.tsx";
import { useTyped } from "../shell/typed.ts";
import { CauseRail } from "./cause.tsx";
import { Causes } from "./causes.tsx";
import css from "./list.module.css";
import { ManyButtons } from "./many.tsx";
import { firstOf, isSilent, labelsOf, ORDERS, type Totals, useRuns, Without } from "./rows.tsx";
import { nameOfRun, RunRail } from "./run.tsx";
import type { RunSearch } from "./search.ts";
import { codeOf, keyOf, runOf } from "./words.ts";

const TO_COME = labelsOf().map(([id, label]): FigureToCome => ({ id, label, trend: true }));
/** The lists of runs, by how many are in each. */
function RunFigures({ label, totals, value, onChange }: { label: string; totals?: Totals; value: RunState; onChange: (state: RunState) => void }) {
  if (!totals) return <Figures waiting label={label} figures={TO_COME} value={value} />;
  const { waiting, later, running, gaveUp, refused, finished, oldest, late, held, behind, trend } = totals;
  const facts: Record<RunState, Omit<Figure, "id" | "label">> = {
    waiting: { value: say.count(waiting, "short"), note: oldest ? `oldest ${say.since(0, oldest)}` : behind.runs ? `${say.count(behind.runs)} switched off` : later ? `${say.count(later)} later` : undefined, tone: late ? "bad" : undefined, trend: trend.waiting },
    running: { value: say.count(running, "short"), note: held ? `${say.count(held)} blocked` : undefined, trend: trend.running },
    failed: { value: say.count(gaveUp), tone: gaveUp ? "bad" : undefined, trend: trend.gaveUp },
    refused: { value: say.count(refused), trend: trend.refused },
    done: { value: say.count(finished), trend: trend.finished },
  };
  return <Figures label={label} figures={labelsOf(totals, value).map(([id, name]) => ({ id, label: name, ...facts[id] }))} value={value} onChange={(next) => onChange(next as RunState)} />;
}
const countOf = ({ waiting, later, running, gaveUp, refused, finished }: Totals): Record<RunState, number> => ({ waiting: waiting + later, running, failed: gaveUp, refused, done: finished });
/** What can be asked for many at once: what the page of each of them offers. Whoever runs is left alone, unless its worker went silent. */
const ASKS: Record<RunState, { verbs: readonly Verb[]; able: (run: RunLine) => boolean } | null> = {
  waiting: { verbs: ["run-now", "cancel"], able: () => true },
  running: { verbs: ["requeue", "cancel"], able: ({ held }) => held },
  failed: { verbs: ["requeue", "ignore"], able: () => true },
  refused: null,
  done: null,
};

type Address = { at: RunSearch; step: (patch: RunSearch) => void; set: (patch: RunSearch) => void };
type Props = Address & { /** undefined while they are counted. */ totals?: Totals; /** Only the runs of this queue. */ kind?: string; /** To choose one. */ which: ReactNode };

/** Every run of the period, or of a queue: how many are in each state, those of one, and the one that is read beside them. */
export function Runs({ at, step, set, totals, kind, which }: Props) {
  const plan = usePlan(`runs of ${kind ?? "every queue"}`, totals && { state: firstOf(totals) }, { state: "waiting" as RunState });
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
    : <RunRail key={read} isHeld={state === "waiting"} {...(read ? runOf(read) : undefined)} />;
  return (
    <>
      <RunFigures label={kind ?? "Runs"} totals={totals} value={state} onChange={(next) => { setFirst(undefined); step({ s: next, by: undefined, cause: undefined, at: undefined }); }} />
      <Split label={isCause ? "This error" : "This run"} open={open && chosen !== undefined} onClose={() => setOpen(false)} rail={rail}>
        <RunsList key={state} state={state} at={at} step={step} silent={totals && isSilent(totals)} counted={totals && countOf(totals)[state]} kind={kind} which={which} selected={slim ? undefined : (at.at ?? first?.id ?? undefined)} onFirst={setFirst} onSelect={(id) => { set(isCause ? { cause: id } : { at: id }); setOpen(true); }} />
      </Split>
    </>
  );
}
const byOf = (state: RunState, { by }: RunSearch) => ORDERS[state].find(({ value }) => value === by)?.value ?? ORDERS[state][0].value;

type ListProps = Omit<Address, "set"> & { state: RunState; /** None ran, waited or failed. */ silent?: boolean; /** How many there were. */ counted?: number; kind?: string; which?: ReactNode; /** Without a choice, the first one is read. */ onFirst: (first: { id: string | null; cause?: Cause } | undefined) => void; selected?: string; onSelect: (id: string) => void };
/** The runs in one state, found, ordered, and grouped by what went wrong when they gave up. */
function RunsList({ state, at: search, step, silent, counted, kind, which: chooser, onFirst, selected, onSelect }: ListProps) {
  const [open, slim, narrow] = [useOpen(), useSlim(), useNarrow()];
  const { q = "", cause } = search;
  const by = byOf(state, search);
  const [text, setText] = useTyped(q, "at");
  const wanted = useDeferredValue(text.trim());
  const grouped = by === "grouped";
  const { place } = useScope();
  const { asked, rows, causes, all, columns, isBad } = useRuns({ state, kind, q: wanted, cause, by });
  const before = useBefore(runListFn, { state, ...(kind && { kind }) }, { part: "run", entity: kind, isEmpty: state === "done" && !wanted && rows?.length === 0 });
  const here = grouped ? (causes?.find(({ id }) => id === cause) ?? causes?.[0]) : undefined;
  const first = grouped ? (causes && null) : rows && (rows[0] ? keyOf(rows[0]) : null);
  useEffect(() => onFirst(first === undefined ? undefined : { id: first, cause: here }), [first, here, onFirst]);
  const acts = useCanAct();
  const asks = acts && !grouped ? ASKS[state] : null;
  const picks = usePicks({ list: JSON.stringify([place, kind, by, wanted, cause]), rows, rowId: keyOf, able: asks?.able ?? null, named: nameOfRun });
  const { clear } = picks;
  const count = picks.whole ? all : picks.picked.size;
  const which = picks.whole ? { filter: { state: state as "waiting", ...(kind && { kind }), ...(wanted && { q: wanted }), ...(cause && { cause }) } } : { ids: [...picks.picked] };
  const empty = wanted ? <Unmatched text={wanted} onClear={() => setText("")} /> : silent ? <Nothing one="run" part="run" entity={kind} kind="run" /> : <Without state={state} counted={counted} />;
  return (
    <Block list title="Runs">
      {asks && picks.picked.size > 0 ? (
        <Bar end={<><Button kind="quiet" onClick={clear}>Clear</Button><ManyButtons main="last" verbs={asks.verbs} which={which} onDone={clear} /></>}>
          <span className={css.count} role="status">{`${say.count(count)} picked`}</span>
          {picks.everyShown && !picks.whole && all > picks.picked.size && state !== "running" && <Button onClick={picks.pickWhole}>{`All ${say.count(all)} that match`}</Button>}
        </Bar>
      ) : (
        <Bar end={<Segmented label="Order" value={by as string} onChange={(next) => step({ by: next === ORDERS[state][0].value ? undefined : (next as RunSearch["by"]), cause: undefined, at: undefined })} options={ORDERS[state]} />}>
          <Field label="Find a run, a customer, an error" hideLabel icon="search" type="search" placeholder={narrow ? "Find a run" : "Find a run, a customer, an error"} shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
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
          before={before && { rows: before.data.rows, says: before.says, onOpen: (key) => open(runOf(key)) }}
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
