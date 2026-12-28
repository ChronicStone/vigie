import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { z } from "@web/lib/search.ts";
import type { TracePage } from "@server/api/trace-page.ts";
import { tracePageFn } from "@web/fns/traces.ts";
import { useAddress } from "@web/lib/address.ts";
import { errorStatus, useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { handed } from "@web/lib/handed.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, copyText, Empty, Field, Hole, IconButton, MenuItem, Name, ObjectHeader, Segmented, Split, Tabs, Tag, ThingMenu, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { BarTools, PageName } from "../shell/bar.tsx";
import { ShareButton } from "../sharing/share.tsx";
import { Lane, LaneToCome, rowsToCome, type LaneHandle, type RowToCome, type Zoom } from "../traces/lane.tsx";
import { mainStep, pathOf, shownSteps } from "../traces/reading.ts";
import { isShort, OnlyLogs, StepRail, StepToCome, UnderSteps, underOf, UnderToCome, type UnderShape } from "../traces/step-rail.tsx";
import { shapeOf, Strip, StripToCome, type StripShape } from "../traces/strip.tsx";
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
type Plan = { job: boolean; tag: boolean; acts: string[]; facts: number; strip: StripShape; broken: boolean; rows: RowToCome[]; under: UnderShape };
const FIRST: Plan = { job: false, tag: true, acts: ["Open route"], facts: 120, strip: { facts: ["Duration", "Usual", "Started", "Release"], parts: 3 }, broken: false, under: { error: 0, usual: true, logs: 1 }, rows: [0, 1, 1, 2, 1].map((depth, i) => ({ depth, name: 18 + ((i * 7) % 12) })) };
const planOf = (trace: TracePage): Plan => ({ job: Boolean(trace.job), tag: tagOf(trace) !== undefined, acts: [actOf(trace)?.[1]].filter((act) => act !== undefined), facts: Math.min(420, factsOf(trace).join("  ").length * 7), strip: shapeOf(trace), broken: isBroken(trace), rows: rowsToCome(trace.steps), under: underOf(trace) });

function TraceRoute() {
  const { id } = Route.useParams();
  const { env } = useScope();
  const asked = useFn(tracePageFn, { id, env });
  const plan = usePlan("trace", asked.data && planOf(asked.data), FIRST);
  if (asked.error && errorStatus(asked.error) === 404) return <><PageName>{id.slice(0, 8)}</PageName><Empty action={<ButtonLink render={<Go to="/traces" />}>All traces</ButtonLink>}>This trace is gone</Empty></>;
  return (
    <>
      <PageName>{id.slice(0, 8)}</PageName>
      <Answer of={asked} waiting={<ToCome id={id} plan={plan} />}>{(trace) => <Trace key={trace.id} trace={trace} />}</Answer>
    </>
  );
}

const nothing = () => {};
/** The page before its trace: what is known of each, its scale and the rows of the last one. */
function ToCome({ id, plan }: { id: string; plan: Plan }) {
  const slim = useSlim();
  const top = <Header id={id} plan={plan} facts={<StripToCome {...plan.strip} />} />;
  return (
    <>
      {!slim && top}
      <Split label="This step" open={false} onClose={nothing} rail={slim ? null : <StepToCome />}>
        {slim && top}
        <Steps only="all" broken={plan.broken} onOnly={nothing} text="" onText={nothing} onLeave={nothing}>{(head) => <LaneToCome rows={plan.rows} head={head}><UnderToCome {...plan.under} /></LaneToCome>}</Steps>
      </Split>
    </>
  );
}

/** The block of the steps: how many, a search, and which of them, on the line of their scale. On a phone they are the head of the block, over the scale. */
function Steps({ count, only, broken, onOnly, text, onText, onLeave, children }: { count?: number; only: "all" | "path"; broken: boolean; onOnly: (only: "all" | "path") => void; text: string; onText: (text: string) => void; /** Back to the rows. */ onLeave: () => void; children: (head: ReactNode) => ReactNode }) {
  const narrow = useNarrow();
  const [isSought, setSought] = useState(false);
  const isOpen = isSought || text !== "";
  const which = [{ value: "all" as const, label: "All" }, { value: "path" as const, label: broken ? "Broken" : "Slow" }];
  const find = isOpen
    ? <Field label="Find a step" hideLabel icon="search" placeholder="Find a step" shortcut="/" autoFocus={isSought} value={text} onValueChange={(next: string) => onText(next)} onBlur={() => setSought(false)} onLeave={() => { setSought(false); onLeave(); }} />
    : <IconButton kind={narrow ? "secondary" : "quiet"} icon="search" label="Find a step" shortcut="/" disabled={count === undefined} onClick={() => setSought(true)} />;
  if (narrow) return <Block list title="Steps" tabs={<Tabs label="Which steps" value={only} onChange={onOnly} tabs={which.map((one) => ({ ...one, count: one.value === "all" ? count : undefined }))} />} actions={find}>{children(null)}</Block>;
  return <Block list title="Steps">{children(<>{!isOpen && <h2>Steps{count !== undefined && <span>{say.count(count)}</span>}</h2>}{find}<Segmented label="Which steps" value={only} onChange={onOnly} options={which} /></>)}</Block>;
}

function Trace({ trace }: { trace: TracePage }) {
  const { at, step, set } = useAddress(Route);
  const slim = useSlim();
  const [text, setText] = useState("");
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState(at.span !== undefined && at.span !== "none");
  const lane = useRef<LaneHandle>(null);
  const { steps } = trace;
  const whole = Math.max(1, trace.lasted);

  const main = useMemo(() => mainStep(steps), [steps]);
  const broken = main?.bad ? main : undefined;
  const path = useMemo(() => pathOf(steps, whole), [steps, whole]);
  const parents = useMemo(() => { const held = new Map<string, number>(); for (const { parent } of steps) if (parent) held.set(parent, (held.get(parent) ?? 0) + 1); return held; }, [steps]);
  const marks = useMemo(() => {
    const loud = new Map(trace.logs.filter(({ level }) => level !== "info" && level !== "debug").map(({ id, at }) => [id, at]));
    return new Map(steps.map((one) => [one.id, one.logs.flatMap((id) => loud.get(id) ?? [])] as const).filter(([, times]) => times.length > 0));
  }, [steps, trace.logs]);
  const kind = at.kind ?? null;
  const shown = useMemo(() => shownSteps(steps, { shut, text, kind, only: at.only ? path : null }), [steps, shut, text, kind, at.only, path]);
  const chosen = at.span === "none" ? undefined : (steps.find(({ id }) => id === at.span) ?? (slim ? undefined : main));
  const zoom = useMemo((): Zoom | null => { const [a, z] = (at.part ?? "").split(",").map(Number); return z && z > a! ? [Math.max(0, a!), Math.min(whole, z)] : null; }, [at.part, whole]);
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

  const top = <Header id={trace.id} trace={trace} facts={<Strip trace={trace} kind={kind} onKind={(next) => step({ kind: next === kind ? undefined : next })} />} />;
  if (!steps.length) return <>{top}<OnlyLogs trace={trace} /></>;
  return (
    <>
      {!slim && top}
      <Split label="This step" open={open && chosen !== undefined} onClose={() => setOpen(false)} rail={chosen ? <StepRail trace={trace} step={chosen} broken={broken} onSelect={onSelect} onClose={slim ? undefined : () => { onSelect(null); lane.current?.focus(); }} /> : null}>
        {slim && top}
        <Steps count={steps.length} only={at.only ?? "all"} broken={isBroken(trace)} onOnly={(next) => step({ only: next === "all" ? undefined : "path" })} text={text} onText={setText} onLeave={() => lane.current?.focus()}>
          {(head) => <Lane ref={lane} steps={shown} all={steps} whole={whole} parents={parents} logs={marks} zoom={zoom} onZoom={onZoom} selected={chosen?.id ?? null} onSelect={onSelect} shut={shut} onFold={onFold} head={head} empty={text ? `Nothing is called "${text}"` : "No step like this"}>{isShort(trace) && <UnderSteps trace={trace} broken={broken} />}</Lane>}
        </Steps>
      </Split>
    </>
  );
}

function tagOf({ failed, status, open }: TracePage) {
  if (failed) return <Tag>{status >= 500 ? `Failed ${status}` : "Failed"}</Tag>;
  if (status >= 400) return <Tag tone="warn">{`Refused ${status}`}</Tag>;
  return open ? <Tag tone="quiet">Not ended</Tag> : status > 0 ? <Tag tone="good">{String(status)}</Tag> : undefined;
}
/** The page it leads to first: what is wrong, the run it is, or the others of its route. */
function actOf({ issue, task, id, route, method }: TracePage): readonly [of: Subject, label: string] | undefined {
  if (issue) return [{ is: "issue", id: issue }, "Open issue"];
  if (task) return [{ is: "run", id: task, trace: id }, "Open run"];
  return route && method ? [{ is: "route", method, route }, "Open route"] : undefined;
}
/** What is said of it beside its name, in words, to know how long the next will be. */
const factsOf = ({ says, customer, user, open, service }: TracePage) => [says, (customer ?? user)?.name, open?.worker, service].filter((fact): fact is string => Boolean(fact));

function Header({ id, trace, plan, facts }: { id: string; facts: ReactNode } & ({ trace: TracePage; plan?: undefined } | { trace?: undefined; plan: Plan })) {
  const narrow = useNarrow();
  // On a phone what a trace leads to is in the one menu of the bar, but the issue behind a broken one: that is what is pressed next.
  const isBeside = (label: string) => !narrow || label === "Open issue";
  const button = <ShareButton page={{ kind: "trace", id }} what="this trace" />;
  const share = narrow ? <BarTools>{button}</BarTools> : button;
  if (!trace) return <ObjectHeader kind={plan.job ? "queue" : "traces"} mono={!plan.job} tag={plan.tag && <Hole w={44} as="tag" />} menu={<More id={id} />} actions={<>{share}{plan.acts.filter(isBeside).map((act) => <Hole key={act} w={92} as="control" />)}</>} facts={facts}><Hole w={plan.facts} /></ObjectHeader>;
  const { failed, job, says, customer, user, open, service, version } = trace;
  const act = actOf(trace);
  return (
    <ObjectHeader kind={job ? "queue" : "traces"} tone={failed ? "bad" : undefined} name={trace.name} mono={!job} tag={tagOf(trace)} menu={<More id={id} trace={trace} act={act && !isBeside(act[1]) ? act : undefined} />} actions={<>{share}{act && isBeside(act[1]) && <ButtonLink render={<Go {...toOf(act[0])} />}>{act[1]}</ButtonLink>}</>} facts={facts}>
      <span className={css.facts}>
        {says && <span>{says}</span>}
        {customer ? <Name bare of={{ is: "account", ...customer }} /> : user && <Name bare of={{ is: "person", ...user }} />}
        {open?.worker && <Name bare of={{ is: "worker", name: open.worker }} />}
        {service && <Name bare of={{ is: "service", name: service }} />}
        {narrow && version && <Name bare of={{ is: "release", name: version }} />}
      </span>
    </ObjectHeader>
  );
}

function More({ id, trace, act }: { id: string; trace?: TracePage | undefined; /** Where it leads, when no button says it. */ act?: ReturnType<typeof actOf> }) {
  const go = useGo();
  const open = (of: Subject) => { const { to, search } = toOf(of); go(to, search); };
  return (
    <ThingMenu of={{ is: "trace", id }} isOpen kind="secondary">
      {act && <MenuItem onSelect={() => open(act[0])}>{act[1]}</MenuItem>}
      {trace?.route && trace.method && actOf(trace)?.[0].is !== "route" && <MenuItem onSelect={() => open({ is: "route", method: trace.method, route: trace.route })}>Open route</MenuItem>}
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
