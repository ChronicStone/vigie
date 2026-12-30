import { useMemo, useState } from "react";
import type { TracePage } from "@server/api/trace-page.ts";
import { Block, Hole, ObjectHeader, Pairs, Recorded, Section, Split, sqlLines, Tag, usePlan } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { count } from "../lib/say.ts";
import { Lane, LaneToCome, rowsToCome, type RowToCome, type Zoom } from "./lane.tsx";
import { Proof, ProofToCome, shownOf, type Shown } from "./proof.tsx";
import { mainStep, shownSteps } from "./reading.ts";
import { Address, addressOf, Cause, causeToCome, CauseToCome, Facts, fieldsOf, isBroke, Statement, StatementToCome, StepBlock, StepBlockToCome, Usual } from "./step-parts.tsx";
import { shapeOf, Strip, StripToCome, type StripShape } from "./strip.tsx";

type Step = TracePage["steps"][number];
/** What the next wait must know of a copy to stand where it will. */
type Plan = { job: boolean; tag: boolean; facts: number; strip: StripShape; rows: RowToCome[]; step: { tag: boolean; proof: Shown; cause: number[][]; sql: number; fields: string[] } | null };
const FIRST: Plan = { job: false, tag: false, facts: 220, strip: { facts: ["Duration", "Usual", "Started", "Release"], parts: 3 }, rows: [0, 1, 1, 2, 1].map((depth, i) => ({ depth, name: 18 + ((i * 7) % 12) })), step: { tag: false, proof: null, cause: [], sql: 0, fields: ["http.request.method", "server.address", "http.response.status_code"] } };

const factsOf = (trace: TracePage) => [(trace.customer ?? trace.user)?.name, trace.service].filter(Boolean).join(", ");
const insideOf = ({ steps }: TracePage, step: Step) => steps.filter(({ parent }) => parent === step.id);
const sqlOf = (step: Step) => (step.statement && step.kind !== "cache" ? sqlLines(step.statement) : "");
const linesIn = (text: string) => (text ? text.split("\n").length : 0);
function planOf(trace: TracePage, step: Step | undefined): Plan {
  return {
    job: Boolean(trace.job), tag: trace.failed || trace.refused, facts: Math.min(420, factsOf(trace).length * 7), strip: shapeOf(trace), rows: rowsToCome(trace.steps),
    step: step ? { tag: isBroke(step), proof: shownOf(step, insideOf(trace, step)), cause: causeToCome(step, trace), sql: linesIn(sqlOf(step)), fields: fieldsOf(step, trace, false).map(([name]) => name) } : null,
  };
}

/** A trace as it was: its steps and the one that matters beside them, without what asks the server for more. Without its content it waits. */
export function StillTrace({ trace }: { trace: TracePage | undefined }) {
  const plan = usePlan("copied trace", trace && planOf(trace, mainStep(trace.steps)), FIRST);
  return trace ? <There trace={trace} /> : <ToCome plan={plan} />;
}

function ToCome({ plan: { job, tag, facts, strip, rows, step } }: { plan: Plan }) {
  const slim = useSlim();
  const top = <ObjectHeader kind={job ? "queue" : "traces"} mono={!job} tag={tag && <Hole w={76} as="tag" />} facts={<StripToCome {...strip} />}><Hole w={facts} /></ObjectHeader>;
  const rail = step && !slim && (
    <StepBlockToCome tag={step.tag}>
      <CauseToCome said={step.cause} />
      {step.sql > 0 && <StatementToCome lines={step.sql} />}
      <ProofToCome shown={step.proof} />
      {step.fields.length > 0 && <Section title="Fields"><Pairs waiting={step.fields} /></Section>}
    </StepBlockToCome>
  );
  return <>{!slim && top}<Split label="This step" rail={rail || null}>{slim && top}<Block list title="Steps"><LaneToCome rows={rows} head={<h2>Steps</h2>} /></Block></Split></>;
}

function There({ trace }: { trace: TracePage }) {
  const { steps, failed, refused, status, job } = trace;
  const slim = useSlim();
  const whole = Math.max(1, trace.lasted);
  const [zoom, setZoom] = useState<Zoom | null>(null);
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const [picked, setPicked] = useState<string | null | undefined>();
  const parents = useMemo(() => { const held = new Map<string, number>(); for (const { parent } of steps) if (parent) held.set(parent, (held.get(parent) ?? 0) + 1); return held; }, [steps]);
  const shown = useMemo(() => shownSteps(steps, { shut, text: "", kind: null, only: null }), [steps, shut]);
  const step = steps.find(({ id }) => id === picked) ?? (picked === undefined && !slim ? mainStep(steps) : undefined);
  const top = <ObjectHeader kind={job ? "queue" : "traces"} tone={failed ? "bad" : undefined} name={trace.name} mono={!job} tag={failed ? <Tag>{status >= 500 ? `Failed ${status}` : "Failed"}</Tag> : refused ? <Tag tone="warn">Refused</Tag> : undefined} facts={<Strip trace={trace} />}>{factsOf(trace)}</ObjectHeader>;
  const [sql, address] = step ? [sqlOf(step), addressOf(step)] : [];
  const fields = step ? fieldsOf(step, trace, false) : [];
  const rail = step && (
    <StepBlock step={step}>
      <Cause step={step} trace={trace} />
      {sql ? <Statement key={step.id} of={sql} /> : address && <Address of={address} />}
      <Usual step={step} />
      <Proof step={step} inside={insideOf(trace, step)} onSelect={setPicked} />
      <Facts step={step} trace={trace} />
      {fields.length > 0 && <Section title="Fields" sum={count(fields.length)}><Pairs rows={fields.map(([name, value]) => [name, <Recorded key={name} name={name} wraps>{value}</Recorded>])} /></Section>}
    </StepBlock>
  );
  return (
    <>
      {!slim && top}
      <Split label="This step" open={slim && step !== undefined} onClose={() => setPicked(null)} rail={rail ?? null}>
        {slim && top}
        <Block list title="Steps"><Lane steps={shown} all={steps} whole={whole} parents={parents} logs={NO_LOGS} zoom={zoom} onZoom={setZoom} selected={step?.id ?? null} onSelect={setPicked} shut={shut} onFold={(id, fold) => setShut((now) => { const next = new Set(now); if (fold) next.add(id); else next.delete(id); return next; })} head={<h2>Steps<span>{steps.length}</span></h2>} empty="No step was recorded" /></Block>
      </Split>
    </>
  );
}
const NO_LOGS: ReadonlyMap<string, readonly number[]> = new Map();
