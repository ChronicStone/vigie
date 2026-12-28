import type { RunLine, RunState } from "@server/api/runs.ts";
import { Go, useGo, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { type Asked, Block, ButtonLink, Table, Tabs, usePlan } from "../kit/index.ts";
import { Causes } from "./causes.tsx";
import { columnsFor, firstOf, LABELS, ORDERS, TOLD, type Totals, useRuns, Without } from "./rows.tsx";
import type { RunSearch } from "./search.ts";
import { keyOf, runOf } from "./words.ts";

/** The runs of one queue, under it: a tab for each state, and each run opens its page. All of them, to search, sort or act on, are a page away. */
export function RunsOfQueue({ kind, isChosen, isStuck, asked, state: chosen, onState }: { kind?: string; isChosen: boolean; /** Those that wait do not go on. */ isStuck: boolean; asked: Asked<Totals>; state?: RunState; onState: (state: RunState) => void }) {
  const totals = asked.data;
  const plan = usePlan(isChosen ? `runs of ${kind}` : "runs of the first queue", totals && { state: firstOf(totals), of: totals.of ?? 0 }, { state: "waiting" as RunState, of: 0 });
  const state = chosen ?? plan.state;
  const counts = totals && { waiting: totals.waiting, running: totals.running, failed: totals.gaveUp, done: totals.finished };
  const all = (search?: RunSearch) => ({ to: "/jobs/runs", search: { kind, s: state, ...search } });
  return (
    <Block
      list
      title="Runs"
      tabs={<Tabs label="Runs" waiting={!totals} tabs={LABELS.map(([value, label]) => ({ value, label, count: counts?.[value], isBad: value === "failed" || (value === "waiting" && isStuck) }))} value={state} onChange={onState} />}
      actions={kind && <ButtonLink kind="quiet" render={<Go {...all()} />}>{counts ? `All ${say.count(counts[state], "short")}` : "All"}</ButtonLink>}
    >
      {kind ? <Few key={`${kind} ${state}`} kind={kind} state={state} of={plan.of} counted={counts?.[state]} onCause={all} /> : <Table label="Runs" columns={columnsFor(state, TOLD, { now: 0, queue: false, byNext: false, within: () => 0 })} rows={undefined} rowId={keyOf} empty="" />}
    </Block>
  );
}

function Few({ kind, state, of, counted, onCause }: { kind: string; counted?: number; state: RunState; of: number; onCause: (search: RunSearch) => { to: string; search: object } }) {
  const [open, go] = [useOpen(), useGo()];
  const { asked, rows, causes, columns, isBad } = useRuns({ state, kind, by: ORDERS[state][0].value }, of);
  if (state !== "failed") return <Table label="Runs" of={asked} columns={columns} rows={rows} rowId={keyOf} onOpen={(key) => open(runOf(key))} actions={wayIn} isBad={isBad} empty={<Without state={state} counted={counted} />} />;
  return <Causes asked={asked} causes={causes} whole={false} onOpen={(cause) => { const { to, search } = onCause({ cause }); go(to, { ...search }); }} empty={<Without state={state} counted={counted} />} />;
}

const wayIn = (one: RunLine) => <ButtonLink kind="quiet" render={<Go {...toOf(runOf(keyOf(one)))} />}>Open run</ButtonLink>;
