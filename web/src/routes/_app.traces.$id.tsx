import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { z } from "@web/lib/search.ts";
import type { TracePage } from "@server/api/trace-page.ts";
import { tracePageFn } from "@web/fns/traces.ts";
import { useAddress } from "@web/lib/address.ts";
import { errorStatus, useFn } from "@web/lib/api.ts";
import { Go } from "@web/lib/go.tsx";
import { handed } from "@web/lib/handed.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, ButtonLink, copyText, Empty, Field, Figures, Hole, MenuItem, Name, ObjectHeader, Segmented, Split, Tag, ThingMenu, usePlan, type FigureToCome } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { BarTools, PageName } from "../shell/bar.tsx";
import { ShareButton } from "../sharing/share.tsx";
import { Lane, LaneToCome, Overview, rowsToCome, type LaneHandle, type RowToCome, type Zoom } from "../traces/lane.tsx";
import { figuresOf, mainStep, pathOf, shownSteps, type Family } from "../traces/reading.ts";
import { StepRail, StepToCome, TraceLogs } from "../traces/step-rail.tsx";
import css from "../traces/trace.module.css";

const search = z.object({
  /** The step in the rail. "none" when it was closed. */
  span: z.string().optional().catch(undefined),
  /** The part on screen, in ms since it began: "120,480". */
  part: z.string().regex(/^\d+(\.\d+)?,\d+(\.\d+)?$/).optional().catch(undefined),
  /** Only what broke it, or what took long. */
  only: z.literal("path").optional().catch(undefined),
  kind: z.enum(["code", "database", "provider", "model", "cache", "queue"]).optional().catch(undefined),
});
export const Route = createFileRoute("/_app/traces/$id")({ validateSearch: search, staticData: { tools: [] }, component: TraceRoute });

const isBroken = ({ steps }: TracePage) => steps.some((one) => one.bad);
/** What the next wait must know of a trace to stand where it will. */
type Plan = { job: boolean; tag: boolean; acts: string[]; facts: number; figures: FigureToCome[]; broken: boolean; rows: RowToCome[] };
const FIRST: Plan = { job: false, tag: false, acts: [], facts: 220, figures: [{ id: "all", label: "Took" }, { id: "code", label: "Code" }, { id: "database", label: "Database" }, { id: "provider", label: "Providers" }], broken: false, rows: [0, 1, 1, 2, 1].map((depth, i) => ({ depth, name: 18 + ((i * 7) % 12) })) };
const planOf = (trace: TracePage): Plan => ({
  job: Boolean(trace.job), tag: tagOf(trace) !== undefined, acts: [trace.issue && "Open issue", trace.task && "Open run"].filter((act) => typeof act === "string" && act !== ""),
  facts: Math.min(420, factsOf(trace).join("  ").length * 7), figures: figuresOf(trace).map(({ id, label, mark, note }) => ({ id, label, mark, ...(note !== undefined && { note: true as const }) })), broken: isBroken(trace), rows: rowsToCome(trace.steps),
});

function TraceRoute() {
  const { id } = Route.useParams();
  const { env } = useScope();
  const asked = useFn(tracePageFn, { id, env });
  const plan = usePlan("trace", asked.data && planOf(asked.data), FIRST);
  if (asked.error && errorStatus(asked.error) === 404) return <><PageName>{id.slice(0, 8)}</PageName><Empty action={<ButtonLink render={<Go to="/traces" />}>All traces</ButtonLink>}>This trace is gone</Empty></>;
  return (
    <>
      <PageName>{id.slice(0, 8)}</PageName>
      <BarTools><ShareButton page={{ kind: "trace", id }} what="this trace" /></BarTools>
      <Answer of={asked} waiting={<ToCome id={id} plan={plan} />}>{(trace) => <Trace key={trace.id} trace={trace} />}</Answer>
    </>
  );
}

const nothing = () => {};
/** The page before its trace: the blocks, the shares and the rows of the last one. */
function ToCome({ id, plan }: { id: string; plan: Plan }) {
  const slim = useSlim();
  const top = <Header id={id} plan={plan} facts={plan.figures.length > 0 && <Figures label="Where the time went" waiting figures={plan.figures} value="all" />} />;
  return (
    <>
      {!slim && top}
      <Split label="This step" open={false} onClose={nothing} rail={slim ? null : <StepToCome />}>
        {slim && top}
        <LaneToCome rows={plan.rows} tools={<Above find={<Field label="Find a step" hideLabel icon="search" placeholder="Find" shortcut="/" disabled />} only="all" broken={plan.broken} onOnly={nothing} strip={<Overview steps={[]} whole={1} zoom={[0, 1]} onZoom={nothing} />} />} />
      </Split>
    </>
  );
}

/** Over the lanes: a search, which steps, and the whole trace in a strip. */
const Above = ({ find, only, broken, onOnly, strip }: { find: ReactNode; only: "all" | "path"; broken: boolean; onOnly: (only: "all" | "path") => void; strip: ReactNode }) => (
  <div className={css.tools}>
    <span className={css.find}>
      {find}
      <Segmented label="Which steps" value={only} onChange={onOnly} options={[{ value: "all", label: "All" }, { value: "path", label: broken ? "Broken" : "Slow" }]} />
    </span>
    {strip}
  </div>
);

function Trace({ trace }: { trace: TracePage }) {
  const { at, step, set } = useAddress(Route);
  const slim = useSlim();
  const [text, setText] = useState("");
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(at.span !== undefined && at.span !== "none");
  const lane = useRef<LaneHandle>(null);
  const { steps } = trace;
  const whole = Math.max(1, trace.lasted);
  const figures = useMemo(() => figuresOf(trace), [trace]);

  const main = useMemo(() => mainStep(steps), [steps]);
  const path = useMemo(() => pathOf(steps, whole), [steps, whole]);
  const parents = useMemo(() => { const held = new Map<string, number>(); for (const { parent } of steps) if (parent) held.set(parent, (held.get(parent) ?? 0) + 1); return held; }, [steps]);
  const marks = useMemo(() => {
    const loud = new Map(trace.logs.filter(({ level }) => level !== "info" && level !== "debug").map(({ id, at }) => [id, at]));
    return new Map(steps.map((one) => [one.id, one.logs.flatMap((id) => loud.get(id) ?? [])] as const).filter(([, times]) => times.length > 0));
  }, [steps, trace.logs]);
  const kind = at.kind ?? null;
  const shown = useMemo(() => shownSteps(steps, { shut, text, kind, only: at.only ? path : null }), [steps, shut, text, kind, at.only, path]);
  const chosen = at.span === "none" ? undefined : (steps.find(({ id }) => id === at.span) ?? (slim ? undefined : main));
  const zoom = useMemo((): Zoom => { const [a, z] = (at.part ?? "").split(",").map(Number); return z && z > a! ? [Math.max(0, a!), Math.min(whole, z)] : [0, whole]; }, [at.part, whole]);
  const onZoom = useCallback((next: Zoom | null) => step({ part: next && next[1] - next[0] < whole * 0.98 ? next.map((ms) => Number(ms.toPrecision(5))).join(",") : undefined }), [step, whole]);
  const onSelect = useCallback((id: string | null) => { set({ span: id ?? "none" }); setOpen(id !== null); }, [set]);
  const onFold = useCallback((id: string, fold: boolean) => setShut((now) => { const next = new Set(now); if (fold) next.add(id); else next.delete(id); return next; }), []);

  // Escape steps back: from a search first, then from a closer look, then from the step.
  useEffect(() => {
    const back = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || slim || (event.target as HTMLElement).closest("input, textarea, [role=dialog], [role=menu]")) return;
      if (text) setText("");
      else if (at.part) onZoom(null);
      else if (chosen) { onSelect(null); lane.current?.focus(); }
    };
    window.addEventListener("keydown", back);
    return () => window.removeEventListener("keydown", back);
  }, [text, at.part, chosen, slim, onSelect, onZoom]);

  const top = <Header id={trace.id} trace={trace} facts={figures.length > 0 && <Figures label="Where the time went" figures={figures} value={kind ?? "all"} onChange={(id) => step({ kind: id === "all" || id === kind ? undefined : (id as Family) })} />} />;
  const tools = (
    <Above only={at.only ?? "all"} broken={isBroken(trace)} onOnly={(next) => step({ only: next === "all" ? undefined : "path" })} strip={<Overview steps={steps} whole={whole} zoom={zoom} onZoom={onZoom} />}
      find={<Field label="Find a step" hideLabel icon="search" placeholder="Find" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} onLeave={() => lane.current?.focus()} />} />
  );
  if (!steps.length) return <><Header id={trace.id} trace={trace} /><TraceLogs trace={trace} logs={trace.logs} /></>;
  return (
    <>
      {!slim && top}
      <Split label="This step" open={open && chosen !== undefined} onClose={() => setOpen(false)} rail={chosen ? <StepRail trace={trace} step={chosen} onSelect={onSelect} onClose={slim ? undefined : () => { onSelect(null); lane.current?.focus(); }} /> : null}>
        {slim && top}
        <Lane ref={lane} steps={shown} parents={parents} logs={marks} zoom={zoom} onZoom={onZoom} selected={chosen?.id ?? null} onSelect={onSelect} shut={shut} onFold={onFold} tools={tools} empty={text ? `Nothing is called "${text}"` : "No step like this"} />
      </Split>
    </>
  );
}

function tagOf({ failed, status, open }: TracePage) {
  if (failed) return <Tag>{status >= 500 ? `Failed ${status}` : "Failed"}</Tag>;
  return status >= 400 ? <Tag tone="quiet">{`Refused ${status}`}</Tag> : open ? <Tag tone="quiet">Not ended</Tag> : undefined;
}
/** What is said of it under its name, in words, to know how long the next will be. */
const factsOf = ({ says, at, steps, took, customer, user, open, service, version }: TracePage) => [says, say.at(at, "full"), !steps.length && took > 0 && say.length(took), (customer ?? user)?.name, open?.worker, service, version.slice(0, 8)].filter((fact): fact is string => Boolean(fact));

function Header({ id, trace, plan, facts }: { id: string; facts?: ReactNode } & ({ trace: TracePage; plan?: undefined } | { trace?: undefined; plan: Plan })) {
  if (!trace) return <ObjectHeader kind={plan.job ? "queue" : "traces"} mono={!plan.job} tag={plan.tag && <Hole w={76} as="tag" />} menu={<More id={id} />} actions={plan.acts.length > 0 && plan.acts.map((act) => <Hole key={act} w={92} as="control" />)} facts={facts}><Hole w={plan.facts} /></ObjectHeader>;
  const { failed, job, says, customer, user, open, service, version } = trace;
  return (
    <ObjectHeader kind={job ? "queue" : "traces"} tone={failed ? "bad" : undefined} name={trace.name} mono={!job} tag={tagOf(trace)}
      menu={<More id={id} trace={trace} />}
      actions={<>{trace.issue && <ButtonLink render={<Go {...toOf({ is: "issue", id: trace.issue })} />}>Open issue</ButtonLink>}{trace.task && <ButtonLink render={<Go {...toOf({ is: "run", id: trace.task, trace: trace.id })} />}>Open run</ButtonLink>}</>} facts={facts}>
      <span className={css.facts}>
        {says && <span>{says}</span>}
        <time>{Date.now() - trace.at < 86_400_000 ? say.clock(trace.at, "second") : say.at(trace.at, "full")}</time>
        {!trace.steps.length && trace.took > 0 && <span>{say.length(trace.took)}</span>}
        {customer ? <Name bare of={{ is: "account", ...customer }} /> : user && <Name bare of={{ is: "person", ...user }} />}
        {open?.worker && <Name bare of={{ is: "worker", name: open.worker }} />}
        {service && <Name bare of={{ is: "service", name: service }} />}
        {version && <Name bare of={{ is: "release", name: version }} />}
      </span>
    </ObjectHeader>
  );
}

function More({ id, trace }: { id: string; trace?: TracePage | undefined }) {
  return (
    <ThingMenu of={{ is: "trace", id }} isOpen kind="secondary">
      {trace && <MenuItem onSelect={() => copyText(briefOf(trace))}>Give to an agent</MenuItem>}
      <MenuItem onSelect={() => copyText(id)}>Copy id</MenuItem>
    </ThingMenu>
  );
}

/** What an agent needs to start, and where it finds the rest. */
const briefOf = (trace: TracePage) =>
  handed({
    asks: trace.failed ? "Find out why the trace below failed." : "Find out where the time of the trace below went.",
    address: location.href,
    mcp: `call open with id trace:${trace.id} for its steps and its lines.`,
    recorded: [
      `${trace.name}, in ${trace.service}`,
      `Took ${say.length(trace.took || trace.lasted)}${trace.usual ? `, usually ${say.length(trace.usual.ms)}` : ""}${trace.failed ? ", and it failed" : ""}`,
      trace.version !== "" && `Release: ${trace.version}`,
      trace.why !== "" && `Why: ${trace.why}`,
      trace.fix !== "" && `Its advice: ${trace.fix}`,
      "Steps:",
      ...trace.steps.slice(0, 80).map((step) => `${"  ".repeat(step.depth)}${step.name}${step.calls.length ? `, ${say.often(step.calls.length)}` : ""}, ${step.missing ? "never reached" : say.length(step.duration)}${step.why ? `, ${step.why}` : ""}${step.file ? `, ${step.file.path}:${step.file.line}` : ""}`),
    ],
  });
