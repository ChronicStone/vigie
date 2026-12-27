import type { ReactElement, ReactNode } from "react";
import type { RoadFile, RoadStep } from "@server/api/thing-file.ts";
import { thingFileFn } from "@web/fns/processes.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { type Subject, toOf, whoIs } from "@web/lib/subject.ts";
import { written } from "@web/lib/write.ts";
import { linesOf, linesOfError, RunActs, RunError, useRun } from "../jobs/run.tsx";
import { LogsBlock, StepsBlock } from "../jobs/tries.tsx";
import { Block, ButtonLink, Code, type Figure, Hole, Ident, Jam, Name, Pairs, Tag, Timeline, type TimelineStep, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import css from "./flows.module.css";
import { kindOf } from "./seen.ts";

const THERE = { held: "Blocked", waiting: "Waiting", missing: "Waiting", running: "Running", failed: "Failed", scheduled: "Planned" } as const;
const isOver = ({ state }: RoadStep) => state === "done" || state === "skipped";
const isWrongAt = (step: RoadStep) => step.state === "held" || step.state === "failed" || step.late;
/** It is stuck at a step: its worker is silent, given up, or past its time. */
export const isBad = (road: RoadFile) => !road.ended && road.steps.some(isWrongAt);

/** Where it is, in the header: "Blocked at Label, 41 min". Said there and nowhere else. */
export function RoadTag({ road }: { road: RoadFile }) {
  const step = road.steps[road.at];
  if (road.ended || !step || isOver(step) || step.state === "ahead") return null;
  const says = step.state === "failed" ? `Failed at ${step.label}` : `${THERE[step.state as keyof typeof THERE]} at ${step.label}, ${say.since(step.from, road.now)}`;
  return <Tag tone={isWrongAt(step) ? undefined : "quiet"}>{says}</Tag>;
}

/** What the header and the road do not say. `alone`: the project says nothing of such things, so these are all the figures there are. */
export function roadFigures({ steps, at, ended, began, now, behind, process }: RoadFile, alone: boolean): Figure[] {
  const start: Figure = { id: "began", label: "Began", value: say.at(began), note: say.ago(began, now) };
  const took: Figure = { id: "took", label: "Took", ...say.read(say.length(ended - began)) };
  if (ended) return alone ? [start, { id: "ended", label: "Ended", value: say.at(ended) }, took] : [took];
  return [...(alone ? [start, { id: "step", label: "Step", value: say.count(at + 1), note: `of ${say.count(steps.length)}` }] : []), ...(behind ? [{ id: "behind", label: "Behind it", ...say.read(say.times(behind, process.noun || "other")) }] : [])];
}

const figureOf = (step: RoadStep, now: number) => (step.state === "failed" ? "failed" : step.state === "skipped" ? "not needed" : step.state === "ahead" ? "not yet" : !step.from ? "done" : step.to ? say.length(step.to - step.from) : say.since(step.from, now));
/** Its steps on one clock. Where it is late, the mark is where the time for that step was up. */
export function RoadBlock({ road, title, picked, onPick }: { road?: RoadFile; /** The flow, when the page is of something else. */ title: string; picked: string; onPick: (kind: string) => void }) {
  if (!road) return <Block kind="steps" title={title || <Hole w={96} />}><Timeline waiting label="Road" /></Block>;
  const { began, now, ended, process } = road;
  const to = Math.max(began + 1, ended || now);
  const steps = road.steps.map((step): TimelineStep => {
    const { kind, label, state, from, limit } = step;
    const isDrawn = from > 0 && state !== "skipped";
    return {
      id: kind, name: <span>{label}</span>, kind: kindOf(step), bad: isWrongAt(step),
      start: isDrawn ? from - began : 0, took: isDrawn ? (step.to || to) - from : 0,
      planned: state === "ahead", lane: isDrawn ? undefined : <></>,
      limit: isDrawn && limit && isWrongAt(step) && state !== "failed" && from + limit < to ? { at: limit, label: `${say.length(limit)} allowed` } : undefined,
      figure: figureOf(step, now),
    };
  });
  return (
    <Block kind="steps" title={process.title} link={<Go {...toOf({ is: "flow", id: process.id })} />}>
      <Timeline label="Road" steps={steps} whole={to - began} format={say.length} hours={{ from: say.at(began, "full"), to: ended ? say.at(ended, "full") : "Now" }} picked={picked} onPick={onPick} />
    </Block>
  );
}

/** Of what the block of a step was made, for its next wait. */
type Plan = { jam: boolean; /** How many lines its error has. */ error: number; facts: string[]; run: boolean; acts: boolean; ran: boolean; /** Its run wrote lines. */ logs: boolean };
const FIRST: Plan = { jam: false, error: 0, facts: ["Started", "Took", "Allowed"], run: true, acts: false, ran: true, logs: true };
/** One that is stuck waits for a worker or a provider, and has its buttons. */
const FIRST_STUCK: Plan = { ...FIRST, jam: true, facts: ["Step", "Started", "Allowed", "Job", "Worker"], acts: true };
const wait = (flow: string, kind: string) => `step ${kind} of ${flow}`;
type Of = { /** The flow and the step, as they are kept for the wait. */ flow: string; kind: string; road?: RoadFile; step?: RoadStep };

function useStepRun({ flow, kind, step }: Of) {
  const asked = useRun(step?.run || undefined);
  const run = step?.run ? asked.data : undefined;
  const isKnown = step !== undefined && (!step.run || run !== undefined || asked.isError);
  return { run, isKnown, name: wait(flow, kind) };
}

/** Who holds it there: the one its queue waits for, or the one this run needed. */
function blockerOf(road: RoadFile, step: RoadStep, run: ReturnType<typeof useStepRun>["run"]) {
  if (!isWrongAt(step) || road.ended) return null;
  const lane = run?.lane;
  return (step === road.steps[road.at] ? road.blocker : null) ?? run?.waitsFor ?? (lane?.bad ? { kind: lane.kind, name: lane.name, host: lane.host, why: lane.kind === "worker" ? "silent" : run?.failure?.status ? String(run.failure.status) : "refuses" } : null);
}

/** One step of it: what is in its way and what can be done, with the error it died of, or how it went. */
export function StepBlock({ stuck, calm, ...of }: Of & { /** On another page than its own: the block has its name, and says the step. */ stuck?: { name: string; link: ReactElement; meta?: string }; calm?: boolean }) {
  const { road, step } = of;
  const narrow = useNarrow();
  const { run, isKnown, name } = useStepRun(of);
  const blocker = road && step && isKnown ? blockerOf(road, step, run) : null;
  const last = run?.tries.at(-1);
  // On the page of a customer it is known to be stuck before it is read.
  const wrong = step ? isWrongAt(step) && !road?.ended : of.kind === "stuck";
  const facts: (readonly [string, ReactNode])[] = !step || !road ? [] : [
    ...(stuck ? [["Step", step.label] as const] : []),
    ...(step.from ? [["Started", say.clock(step.from, "second")] as const] : []),
    ...(step.from && step.to > step.from ? [["Took", say.length(step.to - step.from)] as const] : []),
    ...(step.limit ? [["Allowed", say.length(step.limit)] as const] : []),
    ...(step.off ? [["Switched off", <Ident key="off">{step.off}</Ident>] as const] : []),
    ...(run ? [["Job", <Name key="job" bare of={{ is: "job", name: run.kind }} />] as const] : []),
    ...(last?.worker ? [["Worker", <Name key="worker" bare of={{ is: "worker", name: last.worker }} />] as const] : []),
  ];
  const plan = usePlan(name, step && isKnown ? { jam: blocker !== null, error: run && wrong ? linesOfError(run, narrow) : 0, facts: facts.map(([label]) => label), run: Boolean(step.run), acts: wrong && Boolean(step.run), ran: Boolean(run && last && run.steps[last.trace]), logs: Boolean(run?.logs.length) } : undefined, of.kind === "stuck" ? FIRST_STUCK : FIRST);
  const runOf: Subject | undefined = step?.run ? { is: "run", id: step.run } : undefined;
  return (
    <>
      <Block
        kind={step && !stuck ? kindOf(step) : "queue"}
        tone={wrong ? "bad" : undefined}
        title={stuck?.name ?? step?.label ?? <Hole w={72} />}
        link={stuck?.link}
        meta={stuck?.meta}
        footer={plan.run && <>{plan.acts && <RunActs run={run} first calm={calm} />}{runOf ? <ButtonLink render={<Go {...toOf(runOf)} />}>Open run</ButtonLink> : <Hole w={84} as="control" />}</>}
      >
        {plan.jam && <div className={css.top}>{blocker ? <Jam waiting={(road?.behind ?? 0) + (step?.state === "held" ? 0 : 1)} kind={blocker.kind} name={blocker.name} why={blocker.why} opens={whoIs(blocker)} /> : <Jam />}</div>}
        {isKnown ? <Pairs rows={facts} /> : <Pairs waiting={plan.facts} />}
      </Block>
      {plan.error > 0 && (run ? <RunError run={run} /> : <RunError waiting={plan.error} />)}
    </>
  );
}

/** One that is stuck, on the page of whom it belongs to: the step it is at, who is in the way, and the button. Without `at` it waits. */
export function StuckBlock({ at, nth }: { at?: { flow: string; key: string; name: string; to: string }; /** Only the first one has the white button. */ nth: number }) {
  const { data } = useScoped(thingFileFn, { of: { process: at?.flow ?? "", key: at?.key ?? "" } }, { enabled: at !== undefined });
  const road = data?.road ?? undefined;
  const worth = data?.thing?.facts.find(({ kind, hidden }) => kind === "money" && !hidden);
  return <StepBlock flow={`a customer, ${nth}`} kind="stuck" road={road} step={road && (road.steps.find(isWrongAt) ?? road.steps[road.at])} stuck={at && { name: at.name, link: <Go to={at.to} />, meta: worth && written(worth.value, worth) }} calm={nth > 0} />;
}

/** What the run of a step did, on its own time. */
export function RanBlock(of: Of) {
  const { run, isKnown, name } = useStepRun(of);
  const plan = usePlan<Plan>(name, undefined, FIRST);
  if (isKnown ? !run : !plan.ran) return null;
  return <StepsBlock run={run} trace={run?.tries.at(-1)?.trace ?? ""} title="What it did" />;
}

/** The lines of the run behind a step, for a thing nobody described: then nothing else tells its story. */
export function StepLogs({ onOpen, ...of }: Of & { onOpen: (event: string) => void }) {
  const { run, isKnown, name } = useStepRun(of);
  const plan = usePlan<Plan>(name, undefined, FIRST);
  return (isKnown ? !run : !plan.logs) ? null : <LogsBlock run={run} onOpen={onOpen} />;
}

/** How many lines it takes in a rail. */
export const linesOfSource = (step: RoadStep | undefined) => linesOf(step?.source?.text ?? "", 44);
/** `waiting`: how many lines are to come. */
export function SourceBlock({ step, flow, waiting }: { step?: RoadStep; flow: string; waiting: number }) {
  const { source } = step ?? {};
  return <Block kind="file" title={source ? <Ident>{source.path}</Ident> : <Hole w={160} />} actions={source && <ButtonLink kind="quiet" render={<Go to={toOf({ is: "flow", id: flow }).to} search={{ view: "code" }} />}>Open</ButtonLink>}>{source ? <Code lang="ts" from={source.from}>{source.text}</Code> : <Code lang="ts" waiting={waiting} />}</Block>;
}
