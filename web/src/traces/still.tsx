import { shortRelease } from "../../../server/lib/short-release.ts";
import { useMemo, useState } from "react";
import type { TracePage } from "@server/api/trace-page.ts";
import * as say from "@web/lib/say.ts";
import { iconOf } from "@web/lib/steps.ts";
import { Block, Code, Figures, Hole, Measure, ObjectHeader, Pairs, Split, sqlLines, Tag, toCome, usePlan, type FigureToCome } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { Lane, LaneToCome, rowsToCome, type RowToCome, type Zoom } from "./lane.tsx";
import { Proof, ProofToCome, shownOf, type Shown } from "./proof.tsx";
import { figuresOf, mainStep, shownSteps } from "./reading.ts";

type Step = TracePage["steps"][number];
/** What the next wait must know of a copy to stand where it will. */
type Plan = { job: boolean; tag: boolean; facts: number; figures: FigureToCome[]; rows: RowToCome[]; step: { tag: boolean; proof: Shown; cause: string[]; sql: number; fields: number } | null };
const FIRST: Plan = { job: false, tag: false, facts: 220, figures: [{ id: "all", label: "Took" }, { id: "code", label: "Code" }, { id: "database", label: "Database" }, { id: "provider", label: "Providers" }], rows: [0, 1, 1, 2, 1].map((depth, i) => ({ depth, name: 18 + ((i * 7) % 12) })), step: { tag: false, proof: null, cause: [], sql: 0, fields: 6 } };

const factsOf = (trace: TracePage) => [say.at(trace.at, "full"), (trace.customer ?? trace.user)?.name, trace.service, shortRelease(trace.version)].filter(Boolean).join(", ");
const insideOf = ({ steps }: TracePage, step: Step) => steps.filter(({ parent }) => parent === step.id);
const causeOf = (trace: TracePage, step: Step): [string, string][] => (step.depth === 0 ? ([["Why", trace.why], ["What to do", trace.fix]] as [string, string][]).filter(([, says]) => says) : []);
const sqlOf = (step: Step) => (step.statement && step.kind !== "cache" ? sqlLines(step.statement) : "");
const fieldsOf = (step: Step) => (Object.keys(step.attrs).length ? JSON.stringify(step.attrs, null, 2) : "");
const linesIn = (text: string) => (text ? text.split("\n").length : 0);
function planOf(trace: TracePage, step: Step | undefined): Plan {
  return {
    job: Boolean(trace.job), tag: trace.failed, facts: Math.min(420, factsOf(trace).length * 7), figures: toCome(figuresOf(trace)), rows: rowsToCome(trace.steps),
    step: step ? { tag: Boolean(step.bad && step.why), proof: shownOf(step, insideOf(trace, step)), cause: causeOf(trace, step).map(([name]) => name), sql: linesIn(sqlOf(step)), fields: linesIn(fieldsOf(step)) } : null,
  };
}

/** A trace as it was: its steps and the one that matters beside them, without what asks the server for more. Without its content it waits. */
export function StillTrace({ trace }: { trace: TracePage | undefined }) {
  const plan = usePlan("shared trace", trace && planOf(trace, mainStep(trace.steps)), FIRST);
  return trace ? <There trace={trace} /> : <ToCome plan={plan} />;
}

function ToCome({ plan: { job, tag, facts, figures, rows, step } }: { plan: Plan }) {
  const slim = useSlim();
  const top = <><ObjectHeader kind={job ? "queue" : "traces"} mono={!job} tag={tag && <Hole w={76} as="tag" />}><Hole w={facts} /></ObjectHeader>{figures.length > 0 && <Figures label="Where the time went" waiting figures={figures} />}</>;
  const rail = step && !slim && (
    <>
      <Block kind="steps" title={<Hole w={180} />} tag={step.tag && <Hole w={38} as="tag" />}><Measure /><ProofToCome shown={step.proof} /></Block>
      {step.cause.length > 0 && <Block kind="issue" title="Cause"><Pairs waiting={step.cause} /></Block>}
      {step.sql > 0 && <Block kind="database" title="SQL"><Code lang="sql" waiting={step.sql} /></Block>}
      {step.fields > 0 && <Block kind="steps" title="Fields"><Code lang="json" waiting={step.fields} /></Block>}
    </>
  );
  return <>{!slim && top}<Split label="This step" rail={rail || null}>{slim && top}<LaneToCome rows={rows} tools={null} /></Split></>;
}

function There({ trace }: { trace: TracePage }) {
  const { steps, failed, status, job } = trace;
  const slim = useSlim();
  const whole = Math.max(1, trace.lasted);
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<string | null | undefined>();
  const parents = useMemo(() => { const held = new Map<string, number>(); for (const { parent } of steps) if (parent) held.set(parent, (held.get(parent) ?? 0) + 1); return held; }, [steps]);
  const shown = useMemo(() => shownSteps(steps, { shut, text: "", kind: null, only: null }), [steps, shut]);
  const step = steps.find(({ id }) => id === picked) ?? (picked === undefined && !slim ? mainStep(steps) : undefined);
  const figures = figuresOf(trace);
  const top = (
    <>
      <ObjectHeader kind={job ? "queue" : "traces"} tone={failed ? "bad" : undefined} name={trace.name} mono={!job} tag={failed ? <Tag>{status >= 500 ? `Failed ${status}` : "Failed"}</Tag> : undefined}>{factsOf(trace)}</ObjectHeader>
      {figures.length > 0 && <Figures label="Where the time went" figures={figures} />}
    </>
  );
  const [cause, sql, fields] = step ? [causeOf(trace, step), sqlOf(step), fieldsOf(step)] : [[], "", ""];
  const rail = step && (
    <>
      <Block kind={iconOf(step)} tone={step.bad && !step.carried ? "bad" : undefined} title={step.name} tag={step.bad && step.why ? <Tag>{step.why}</Tag> : undefined}>
        {step.missing ? <Measure value="Never reached" /> : <Measure {...say.read(say.length(step.duration))} label={step.duration < whole ? `${say.share(step.duration / whole)} of the trace` : undefined} aside={step.usual ? `usually ${say.length(step.usual.ms)}` : undefined} />}
        <Proof step={step} inside={insideOf(trace, step)} onSelect={setPicked} />
      </Block>
      {cause.length > 0 && <Block kind="issue" title="Cause"><Pairs rows={cause} /></Block>}
      {sql && <Block kind="database" title="SQL"><Code lang="sql">{sql}</Code></Block>}
      {fields && <Block kind="steps" title="Fields"><Code lang="json">{fields}</Code></Block>}
    </>
  );
  return (
    <>
      {!slim && top}
      <Split label="This step" open={slim && step !== undefined} onClose={() => setPicked(null)} rail={rail ?? null}>
        {slim && top}
        <Lane steps={shown} parents={parents} logs={NO_LOGS} whole={whole} zoom={zoom ?? [0, whole]} onZoom={setZoom} selected={step?.id ?? null} onSelect={setPicked} shut={shut} onFold={(id, fold) => setShut((now) => { const next = new Set(now); if (fold) next.add(id); else next.delete(id); return next; })} tools={null} empty="No step was recorded" />
      </Split>
    </>
  );
}
const NO_LOGS: ReadonlyMap<string, readonly number[]> = new Map();
