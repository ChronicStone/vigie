import { useMemo } from "react";
import type { QueueFile } from "@server/api/queue-file.ts";
import type { RunState } from "@server/api/runs.ts";
import { runTotalsFn } from "@web/fns/jobs.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Subject, toOf, whoIs } from "@web/lib/subject.ts";
import { Block, ButtonLink, Chart, ChartGroup, type ChartSeries, Hole, Line, type LineProps, Lines, Pairs, Tag, ThingMenu, usePlan } from "../kit/index.ts";
import { RunButton, useCanAct } from "../shell/act.tsx";
import { Team } from "../shell/team.tsx";
import { RunsOfQueue } from "./list.tsx";
import { ManyButtons } from "./many.tsx";
import { endedAt, isStuck, stateOf } from "./words.ts";

const opens = (of: Subject, label = "Open") => <ButtonLink render={<Go {...toOf(of)} />}>{label}</ButtonLink>;
const sum = (values: readonly (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);

type Plan = { state: number; acts: number; facts: number; waits: boolean };
const FIRST: Plan = { state: 0, acts: 0, facts: 1, waits: false };
const TRIES = 168;
/** How wide a letter of a tag is, more or less. */
const LETTER = 6.6;

/** One queue: how it stands, who is in its way, how its runs went, and the runs themselves. Its name is known at once, the rest comes with its file. */
export function QueueRead({ kind, isChosen, file, state, onState }: { kind?: string; /** Somebody asked for it. The first of the list waits by its own plan: which one it will be is not known yet. */ isChosen: boolean; file?: QueueFile; state?: RunState; onState: (state: RunState) => void }) {
  const { live, to, params } = useScope();
  const totals = useScoped(runTotalsFn, { kind: kind ?? "" }, { enabled: kind !== undefined });
  const said = file && stateOf(file.queue, file.now);
  const facts = file && factsOf(file);
  const stuck = file !== undefined && isStuck(file.queue);
  // Runs that come and go in a second are no queue: it is drawn when they do not go.
  const waits = file !== undefined && (stuck || file.queue.late);
  const plan = usePlan(isChosen ? `queue ${kind}` : "the first queue", file && facts && { state: said?.length ?? 0, acts: Number(isStuck(file.queue)), facts: facts.length, waits }, FIRST);
  const series = useMemo(() => file && seriesOf(file), [file]);
  const { queue, start = 0, step = 60_000 } = file ?? {};
  const waiting = queue ? queue.waiting + (queue.held?.runs ?? 0) : 0;
  return (
    <>
      <Block
        kind="queue"
        tone={stuck ? "bad" : undefined}
        title={kind ?? <Hole w={148} />}
        tag={<>{said ? <Tag tone={stuck ? "bad" : "quiet"}>{said}</Tag> : !file && plan.state > 0 && <Hole w={Math.round(plan.state * LETTER) + 16} as="tag" />}{kind && <Team job={kind} />}</>}
        meta={queue && (waiting ? `${say.count(waiting)} ${queue.noun || "waiting"}, oldest ${say.since(0, queue.held?.oldest ?? queue.oldest)}` : file?.every)}
        actions={<>{kind && <ThingMenu of={{ is: "job", name: kind }} isOpen kind="secondary" />}{file ? <Acts file={file} /> : Array.from({ length: plan.acts }, (_, nth) => <Hole key={nth} w={92} as="control" />)}</>}
      >
        {(facts ? facts.length > 0 : plan.facts > 0) && <Lines label="Around this queue" waiting={facts ? false : plan.facts}>{facts?.map((fact, nth) => <Line key={fact.id} nth={nth} {...fact} />)}</Lines>}
      </Block>
      <Block kind="chart" title="Runs">
        <ChartGroup period={file ? [start, start + file.again.length * step] : [params.from, params.to]} now={live ? to : undefined} events={file && waits ? [{ at: start + file.again.length * step - 1, label: `${say.count(waiting)} waiting`, tone: "bad" }] : undefined}>
          {file ? waits && <Chart title="Waiting" kind="steps" quiet names start={start} step={step} height={88} series={[{ id: "waiting", label: "Waiting", tone: "bad", fill: true, values: file.queue.trend.waiting }]} /> : plan.waits && <Chart waiting quiet title="Waiting" height={88} />}
          {series ? <Chart title="Runs" kind="bars" start={start} step={step} height={TRIES} series={series} /> : <Chart waiting title="Runs" kind="bars" height={TRIES} series={SERIES} />}
        </ChartGroup>
      </Block>
      <RunsOfQueue kind={kind} isChosen={isChosen} asked={totals} state={state} onState={onState} />
    </>
  );
}

/** What solves it is white, and stands last. */
function Acts({ file: { queue } }: { file: QueueFile }) {
  const acts = useCanAct();
  const { id, blocker, stopped, waiting } = queue;
  if (blocker?.run) return <>{opens({ is: "run", id: blocker.run }, "Open run")}<RunButton id={blocker.run} about={id} verb="requeue" on={{ job: id, stands: "held" }} kind="primary">Hand over</RunButton></>;
  return acts && (blocker || stopped) && waiting > 0 ? <ManyButtons main="first" verbs={["run-now"]} count={waiting} which={{ filter: { state: "waiting", kind: id } }} /> : null;
}

type Fact = LineProps & { id: string };
/** Whoever is in the way, what rings because of it, and the last error: each one opens its page. */
function factsOf({ queue, provider, alerts, last, now }: QueueFile): Fact[] {
  const { blocker, stopped } = queue;
  const why = last && [["Why", last.why], ["What to do", last.fix]].filter((pair): pair is [string, string] => Boolean(pair[1]));
  const who = blocker && whoIs(blocker);
  const inTheWay = blocker && { id: "blocker", name: blocker.name, note: blocker.why, state: provider && `${say.count(provider.allowed)} of ${say.count(provider.now)} a minute go through`, figure: say.since(blocker.since, now), bad: true };
  return [
    ...(inTheWay ? [who ? { ...inTheWay, to: who } : inTheWay] : []),
    ...(stopped?.run ? [{ id: "stopped", name: "Last run", note: stopped.worker, figure: endedAt(stopped.at), to: { is: "run" as const, id: stopped.run } }] : []),
    ...alerts.map((one) => ({ id: `alert ${one.incident}`, name: one.name, note: "Alert", figure: say.since(one.since, now), bad: true, to: { is: "incident" as const, id: String(one.incident) } })),
    ...(last ? [{ id: "last", name: last.message || last.name, note: "Last error", figure: endedAt(last.at), to: last.issue ? { is: "issue" as const, id: last.issue } : { is: "run" as const, id: last.run }, ...(why?.length && { under: <Pairs rows={why} /> }) }] : []),
  ];
}

const SERIES = [{ id: "tries", label: "Tries", tone: 1 }, { id: "again", label: "Refused", tone: 3 }, { id: "failed", label: "Failed for good", tone: "bad" }] as const;
/** A bar is every try of its time. What was refused and what failed are parts of it, and named only when there are some. */
function seriesOf({ queue: { trend }, again }: QueueFile): ChartSeries[] {
  const tries = again.map((tried, i) => (tried === null ? null : tried + (trend.finished[i] ?? 0) + (trend.gaveUp[i] ?? 0)));
  return [{ ...SERIES[0], values: tries }, ...(sum(again) ? [{ ...SERIES[1], values: again }] : []), ...(sum(trend.gaveUp) ? [{ ...SERIES[2], values: trend.gaveUp }] : [])];
}
