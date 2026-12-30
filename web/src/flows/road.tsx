import type { ReactElement, ReactNode } from "react";
import type { RoadFile, RoadStep } from "@server/api/thing-file.ts";
import { thingFileFn } from "@web/fns/processes.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import { blamed } from "@web/lib/lanes.ts";
import * as say from "@web/lib/say.ts";
import { toOf, whoIs } from "@web/lib/subject.ts";
import { written } from "@web/lib/write.ts";
import { linesOfError, RunError, useRun, useRunHead } from "../jobs/run.tsx";
import { LogsBlock } from "../jobs/tries.tsx";
import { Block, Code, Empty, EmptyToCome, type Figure, Hole, Ident, Jam, lettersOf, Line, Lines, Name, Pairs, type Stage, Stages, stagesOf, type StageToCome, State, Tag, TimeLanes, usePlan, Words } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { kindOf } from "./seen.ts";

const THERE = { held: "Blocked", waiting: "Waiting", missing: "Waiting", running: "Running", failed: "Failed", scheduled: "Planned" } as const;
const isOver = ({ state }: RoadStep) => state === "done" || state === "ended" || state === "skipped";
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

/** How long it took, how often it was tried, or since when it is there. `tries`: how many times each run failed. */
const figureOf = ({ state, from, to, run }: RoadStep, now: number, tries: ReadonlyMap<string, number>) => (state === "failed" ? ((tries.get(run) ?? 0) > 1 ? say.times(tries.get(run)!, "try") : "Failed") : state === "skipped" ? "Not needed" : state === "ahead" ? "Not yet" : !from ? (state === "done" ? "Done" : "") : to ? say.length(to - from) : say.since(from, now));
const stageOf = (step: RoadStep, now: number, tries: ReadonlyMap<string, number>): Stage => ({ id: step.kind, name: step.label, bad: isWrongAt(step), state: step.state === "held" || step.state === "failed" || step.state === "done" || step.state === "ended" || step.state === "skipped" || step.state === "ahead" ? step.state : "now", figure: figureOf(step, now, tries) });
/** What the wait of the next one keeps of its steps. */
export const stepsToCome = (road: RoadFile, tries: ReadonlyMap<string, number>) => stagesOf(road.steps.map((step) => stageOf(step, road.now, tries)));
/** Its steps, side by side. The one that is chosen is read under them. */
export function RoadSteps({ road, waiting, tries, picked, onPick }: { road?: RoadFile; /** How many the flow has, or those of the last one. */ waiting: number | readonly StageToCome[]; tries: ReadonlyMap<string, number>; picked: string; onPick: (kind: string) => void }) {
  return road ? <Stages label="Steps" steps={road.steps.map((step) => stageOf(step, road.now, tries))} picked={picked} onPick={onPick} /> : <Stages waiting={waiting} label="Steps" />;
}

/** Of what the block of a step was made, for its next wait. */
type Plan = { jam: boolean; /** How many lines its error has. */ error: number; facts: string[]; run: boolean; acts: boolean };
const FIRST: Plan = { jam: false, error: 0, facts: ["Started", "Took", "Allowed"], run: true, acts: false };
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

/** How the run of this step went is known, or it has none. */
export function useIsRunKnown(step: RoadStep | undefined) {
  const { data, isError } = useRun(step?.run || undefined);
  return !step?.run || data !== undefined || isError;
}

/** Who holds it there: the one its queue waits for, or the one this run needed. */
function blockerOf(road: RoadFile, step: RoadStep, run: ReturnType<typeof useStepRun>["run"]) {
  if (!isWrongAt(step) || road.ended) return null;
  const lane = run?.lane;
  return (step === road.steps[road.at] ? road.blocker : null) ?? run?.waitsFor ?? (lane?.bad ? { kind: lane.kind, name: lane.name, host: lane.host, why: lane.kind === "worker" ? "silent" : run?.failure?.status ? String(run.failure.status) : "refuses" } : null);
}

/** One step of it: what is in its way and what can be done, with the error it died of, or how it went. */
function StepBlock({ stuck, calm, ...of }: Of & { /** On another page than its own: the block has its name, and says the step. */ stuck?: { name: string; link: ReactElement; meta?: string }; calm?: boolean }) {
  const { road, step } = of;
  const narrow = useNarrow();
  const { run, isKnown, name } = useStepRun(of);
  const blocker = road && step && isKnown ? blockerOf(road, step, run) : null;
  const last = run?.tries.at(-1);
  // On the page of a customer it is known to be stuck before it is read, and never before the customer is.
  const wrong = step ? isWrongAt(step) && !road?.ended : stuck !== undefined;
  const facts: (readonly [string, ReactNode])[] = !step || !road ? [] : [
    ...(stuck ? [["Step", step.label] as const] : []),
    ...(step.from ? [["Started", say.clock(step.from, "second")] as const] : []),
    ...(step.from && step.to > step.from ? [["Took", say.length(step.to - step.from)] as const] : []),
    ...(step.limit ? [["Allowed", say.length(step.limit)] as const] : []),
    ...(step.off ? [["Switched off", <Ident key="off">{step.off}</Ident>] as const] : []),
    ...(run ? [["Job", <Name key="job" bare of={{ is: "job", name: run.kind }} />] as const] : []),
    ...(last?.worker ? [["Worker", <Name key="worker" bare of={{ is: "worker", name: last.worker }} />] as const] : []),
  ];
  const plan = usePlan(name, step && isKnown ? { jam: blocker !== null, error: run && wrong ? linesOfError(run, narrow) : 0, facts: facts.map(([label]) => label), run: Boolean(step.run), acts: wrong && Boolean(step.run) } : undefined, of.kind === "stuck" ? FIRST_STUCK : FIRST);
  const head = useRunHead({ id: step?.run || undefined, run, acts: plan.acts, calm });
  return (
    <>
      <Block
        kind={step && !stuck ? kindOf(step) : "queue"}
        tone={wrong ? "bad" : undefined}
        title={stuck?.name ?? step?.label ?? <Hole w={72} />}
        link={stuck?.link}
        meta={stuck?.meta}
        {...(step ? head : plan.run && { actions: <Hole w={84} as="control" /> })}
      >
        {plan.jam && (blocker ? <Jam waiting={(road?.behind ?? 0) + (step?.state === "held" ? 0 : 1)} kind={blocker.kind} name={blocker.name} why={blocker.why} opens={whoIs(blocker)} /> : <Jam />)}
        {isKnown ? <Pairs rows={facts} /> : <Pairs waiting={plan.facts} />}
      </Block>
      {plan.error > 0 && (run ? <RunError run={run} /> : <RunError waiting={plan.error} />)}
    </>
  );
}

/** One that is stuck, on the page of whom it belongs to: the step it is at, who is in the way, and the button. Without `at` it waits. */
export function StuckBlock({ at, nth }: { at?: { flow: string; key: string; name: string; to: string; /** When it was seen to be stuck: the period of the page may be another. */ in: { from: number; to: number } }; /** Only the first one has the white button. */ nth: number }) {
  const { data } = useScoped(thingFileFn, { of: { process: at?.flow ?? "", key: at?.key ?? "" }, ...at?.in }, { enabled: at !== undefined });
  const road = data?.road ?? undefined;
  const worth = data?.thing?.facts.find(({ kind, hidden }) => kind === "money" && !hidden);
  return <StepBlock flow={`a customer, ${nth}`} kind="stuck" road={road} step={road && (road.steps.find(isWrongAt) ?? road.steps[road.at])} stuck={at && { name: at.name, link: <Go to={at.to} />, meta: worth && written(worth.value, worth) }} calm={nth > 0} />;
}

/** The step that is chosen: who did it, what is in its way, and what its last try waited for. */
export function StepRun({ calm, ...of }: Of & { /** The page has its white button already. */ calm: boolean }) {
  const { road, step } = of;
  const { run, isKnown, name } = useStepRun(of);
  const wrong = step !== undefined && isWrongAt(step) && !road?.ended;
  const blocker = road && step && step.state !== "failed" && isKnown ? blockerOf(road, step, run) : null;
  const last = run?.tries[run.told];
  const plan = usePlan(`${name}, its run`, step && isKnown ? { jam: blocker !== null, worker: last?.worker?.length ?? 0, run: Boolean(step.run), none: !last, acts: wrong && Boolean(step.run) } : undefined, { jam: false, worker: 8, run: true, none: false, acts: false });
  const head = useRunHead({ id: step?.run || undefined, run, acts: plan.acts, calm });
  const failed = Boolean(last?.failed) || (run?.state === "HELD" && last !== undefined);
  return (
    <Block
      kind={step ? kindOf(step) : "queue"}
      title={run ? <Ident>{run.kind}</Ident> : step && isKnown ? step.label : <Hole w={128} />}
      called={run?.kind ?? step?.label}
      link={run && <Go {...toOf({ is: "job", name: run.kind })} />}
      meta={last?.worker ?? (!isKnown && plan.worker > 0 && <Hole w={plan.worker * LETTER} />)}
      under
      {...(step ? head : plan.run && { actions: <Hole w={84} as="control" /> })}
    >
      {plan.jam && (blocker ? <Jam waiting={(road?.behind ?? 0) + (step?.state === "held" ? 0 : 1)} kind={blocker.kind} name={blocker.name} why={blocker.why} opens={whoIs(blocker)} /> : <Jam />)}
      {!isKnown ? <>{plan.none && <EmptyToCome />}<TimeLanes waiting label={ONE} /></>
        : run && last ? <TimeLanes label={ONE} of={run.lanes && (failed ? blamed(run.lanes) : run.lanes)} format={say.length} many={say.asked} open={(span) => ({ to: toOf({ is: "trace", id: last.trace }).to, search: { span } })} about={<><small>{`Try ${last.n}`}</small>{say.at(last.start).includes(":") ? say.clock(last.start, "second") : say.at(last.start, "full")}</>} />
        : <Empty kind="run" behind={<TimeLanes waiting label={ONE} />}>{run ? "Not taken yet" : NO_RUN[step!.state] ?? "No run is known"}</Empty>}
    </Block>
  );
}
const ONE = "Last try";
/** How wide a letter of a worker is, more or less. */
const LETTER = 7;
const NO_RUN: Partial<Record<RoadStep["state"], string>> = { ahead: "Not yet", skipped: "Not needed", ended: "It ended here" };

const nameOfFile = (path: string) => path.slice(path.lastIndexOf("/") + 1);
/** What the chosen step gave up on: where the code gave way, how many failed as it did, and what to do. */
export function StepError(of: Of) {
  const { run, isKnown, name } = useStepRun(of);
  const last = run?.state === "DONE" ? undefined : run?.tries.findLast(({ failed }) => failed);
  const { source, broke, same = 0 } = run ?? {};
  const at = source ?? (broke && { path: broke.file, line: broke.line });
  const noun = of.road?.process.noun || "run";
  const facts = [...(same > 1 ? [["Same error", `${say.times(same, noun)} in 24 h`] as const] : []), ...(last?.why ? [["Why", last.why] as const] : []), ...(last?.fix ? [["What to do", last.fix] as const] : [])];
  const times = run?.tries.filter(({ failed }) => failed).length ?? 0;
  const title = last ? last.message || last.code || "Failed" : "";
  const plan = usePlan(`${name}, its error`, last && { title: lettersOf(title), many: times > 1, at: Boolean(at), code: source?.lines.length ?? 0, facts: facts.map(([label]) => label) }, { title: [22], many: false, at: true, code: 0, facts: ["Same error", "Why"] });
  if (isKnown && !last) return null;
  if (!run || !last) return <Block kind="issue" asks title={<Words of={plan.title} wide={LETTER} />} actions={plan.many && <Hole w={24} />}>{plan.at && <Lines label="Broke at" waiting={1} />}{plan.code > 0 && <Code lang="ts" waiting={plan.code} />}{plan.facts.length > 0 && <Pairs waiting={plan.facts} />}</Block>;
  return (
    <Block kind="issue" tone="bad" asks title={title} actions={times > 1 && <State tone="bad">{say.count(times)}</State>}>
      {at && <Lines label="Broke at"><Line name={<Ident>{broke?.fn || nameOfFile(at.path)}</Ident>} figure={<Ident>{`${nameOfFile(at.path)}:${at.line}`}</Ident>} /></Lines>}
      {source && <Code lang="ts" from={source.lines[0]?.n} hit={source.line}>{source.lines.map(({ text }) => text).join("\n")}</Code>}
      <Pairs rows={facts} />
    </Block>
  );
}

/** What is known of the chosen step beside its run. `run`: undefined when it has none. */
export function useStepFacts(of: Of) {
  const { run, isKnown } = useStepRun(of);
  const { road, step } = of;
  if (!road || !step || !isKnown) return undefined;
  const last = run?.tries[run.told];
  return [
    ...(step.from ? [[step.state === "failed" ? "Gave up" : "Started", momentOf(step.from)] as const] : []),
    ...(step.from && step.to > step.from ? [["Took", say.length(step.to - step.from)] as const] : []),
    ...(step.limit && !step.to ? [["Allowed", say.length(step.limit)] as const] : []),
    ...(last?.version ? [["Release", last.version, { is: "release", name: last.version }] as const] : []),
    ...(last && last.retryAt > road.now ? [["Next try", say.at(last.retryAt)] as const] : []),
    ...(road.ended > road.began ? [["In all", say.length(road.ended - road.began)] as const] : []),
    ...(road.behind ? [["Behind it", say.times(road.behind, road.process.noun || "other")] as const] : []),
    ...(step.off ? [["Switched off", step.off] as const] : []),
  ];
}
const momentOf = (time: number) => (say.at(time).includes(":") ? say.clock(time, "second") : say.at(time, "full"));

/** The lines of the run behind a step, for a thing nobody described: then nothing else tells its story. */
export function StepLogs({ onOpen, ...of }: Of & { onOpen: (event: string) => void }) {
  const { run, isKnown, name } = useStepRun(of);
  const { logs } = usePlan(`${name}, its lines`, isKnown ? { logs: Boolean(run?.logs.length) } : undefined, { logs: true });
  return (isKnown ? !run : !logs) ? null : <LogsBlock run={run} onOpen={onOpen} />;
}

/** Where the definition of the flow asks for the chosen step. */
export function StepSource({ step, flow, kind }: Of) {
  const { source } = step ?? {};
  const lines = usePlan(`code of step ${kind} of ${flow}`, step && (source?.text.split("\n").length ?? 0), 8);
  if (!lines) return null;
  return <Block kind="file" title={source ? <Ident>{source.path}</Ident> : <Hole w={160} />}>{source ? <Code lang="ts" from={source.from}>{source.text}</Code> : <Code lang="ts" waiting={lines} />}</Block>;
}
