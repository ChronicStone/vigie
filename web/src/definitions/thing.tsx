import { isValidElement, type ReactNode, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Event, ThingPage } from "@server/api/definitions.ts";
import type { RoadFile } from "@server/api/thing-file.ts";
import type { ShownFact } from "@server/definitions/shown.ts";
import { thingFileFn } from "@web/fns/processes.ts";
import { type Extra, keyOf, useScoped } from "@web/lib/api.ts";
import { useNow } from "@web/lib/clock.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { PageName } from "@web/shell/bar.tsx";
import { OrGone } from "@web/shell/gone.tsx";
import { isBad, roadFigures, RoadSteps, stepsToCome, RoadTag, StepError, StepLogs, StepRun, StepSource, useIsRunKnown, useStepFacts } from "../flows/road.tsx";
import { Answer, Block, ButtonLink, columnsOf, copyText, type Figure, Figures, type FigureToCome, Hole, Ident, type Kind, MenuItem, ObjectHeader, Pairs, Parts, Read, Sheet, Split, type StageToCome, State, Table, Tag, ThingMenu, toCome, type Columns, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { useScreen } from "../kit/slot.tsx";
import css from "./definitions.module.css";
import { Thing } from "./named.tsx";
import { isWho, shortOf, spoken } from "./order.ts";
import { type Layouts, useLayouts } from "@web/lib/definitions.ts";
import { written } from "@web/lib/write.ts";

type File = { thing: ThingPage | null; road: RoadFile | null };
/** What the wait keeps of such things: which blocks they have, and how long each is. */
type Plan = { kind: Kind; tag: boolean; acts: number; figures: FigureToCome[]; flow: string; /** How many the flow has, or those of the last one. */ steps: number | StageToCome[]; at: string; error: boolean; facts: string[]; described: boolean; /** The step has a run to show, or should have one. */ ran: boolean; says: boolean; /** What at least one line of its story has. */ ends: boolean; took: boolean };
const FIRST: Plan = { kind: "file", tag: true, acts: 1, figures: [], flow: "", steps: 0, at: "", error: false, facts: [], described: true, ran: true, says: false, ends: true, took: true };
/** It goes through a flow, and nobody opened one of them yet. */
const ANY = "any";
/** The first of its kind that is opened waits for what the project says of them all: its facts, and whether they go through a flow. */
const firstOf = ({ entities, flows }: Layouts, of: string): Plan => {
  const kind = entities[of] ?? Object.values(entities).find((one) => one.flows.includes(of));
  const steps = Math.max(0, ...(kind?.flows ?? [of]).map((flow) => flows[flow] ?? 0));
  // When the app says nothing of it, its flow says when it began and at which step it is.
  const many = Math.min(MOST, kind?.facts.length || (steps && 2));
  return { ...FIRST, figures: many < 2 ? [] : Array.from({ length: many }, (_, i) => ({ id: String(i), label: "" })), ...(steps > 0 && { flow: ANY, steps }) };
};
const MOST = 5;
/** Longer than that it is read among the facts. */
const LONG = 28;

const shown = (fact: ShownFact) => (fact.hidden ? "Hidden" : written(fact.value, fact));
const timeOf = ({ kind, value, hidden }: ShownFact) => (hidden || !(kind === "time" || (typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value))) ? 0 : new Date(value as string | number).getTime() || 0);
/** Who it is for, how much, how many, how it stands, then when. */
function rankOf(fact: ShownFact, whose: string | undefined) {
  if (timeOf(fact)) return 4;
  if (fact.kind === "money") return 1;
  if (typeof fact.value === "number") return 2;
  return fact.thing || (whose && fact.value === whose) || isWho(fact.label) ? 0 : 3;
}

/** What the app says of it, each fact said once: five short ones are the figures, the others stand in a block. */
function saidOf({ thing, road }: File) {
  // One without a value says nothing.
  const facts = (thing?.facts ?? []).filter(({ hidden, value }) => hidden || (value !== null && value !== ""));
  const row = facts.filter((fact) => shown(fact).length <= LONG).map((fact, i) => ({ fact, i, rank: rankOf(fact, road?.customer) })).toSorted((a, b) => a.rank - b.rank || a.i - b.i).slice(0, MOST).map(({ fact }) => fact);
  const figures: Figure[] = row.map((fact) => { const time = timeOf(fact); return { id: fact.label, label: fact.label, ...(time ? { value: say.at(time), note: say.ago(time) } : fact.kind === "duration" ? say.read(shown(fact)) : { value: shown(fact) }) }; });
  if (road && figures.length < MOST) figures.push(...roadFigures(road, !figures.length).slice(0, MOST - figures.length));
  // One figure alone makes no row.
  const few = figures.length < 2;
  return { figures: few ? [] : figures, rest: facts.filter((fact) => few || !row.includes(fact)) };
}

const stepOf = (road: RoadFile | null | undefined, picked: string | undefined) => road?.steps.find(({ kind }) => kind === picked) ?? road?.steps[road.at];
/** The error to open first, while something is wrong with it. */
const issueOf = ({ thing, road }: File) => (road ? (road.steps[road.at]?.state === "failed" && !road.ended ? thing?.issues[0] : undefined) : thing?.issues[0]);
function planOf(file: File, picked: string | undefined): Plan {
  const { thing, road } = file;
  const { figures, rest } = saidOf(file);
  const step = stepOf(road, picked);
  return {
    kind: "file", tag: road ? !road.ended : thing!.held !== null || thing!.issues.length > 0, acts: Number(Boolean(thing?.link)) + Number(Boolean(issueOf(file))), figures: toCome(figures),
    flow: road?.process.id ?? "", steps: road ? stepsToCome(road, triesOf(thing)) : 0, at: step?.kind ?? "", error: step?.state === "failed", facts: rest.map(({ label }) => label), described: thing !== null, ran: !step?.noRun || Boolean(step.run) || !thing,
    says: thing?.events.some((event) => saidBy(event)) ?? false, ends: thing?.events.some(({ outcome, open }) => outcome || open) ?? true, took: thing?.events.some(({ ms, open }) => ms && !open) ?? true,
  };
}
/** How many times each of its runs failed. */
const triesOf = (thing: ThingPage | null | undefined) => new Map([...Map.groupBy((thing?.events ?? []).filter(({ task, outcome }) => task && outcome === "failed"), ({ task }) => task)].map(([run, all]) => [run, all.length]));

/**
 * The page of one of your things, waiting or there: how far it got, what holds it, and all that happened to it, across requests, jobs and errors.
 * Without a definition of it, its road alone. `of`: what things of its kind share, "order", for the wait of the next one. `id`: how it is asked for, until its name is known.
 */
function ThingFile({ file, of, id: asked, up, picked, onPick }: Way & { file?: File }) {
  const { thing, road } = file ?? {};
  const slim = useSlim();
  const open = useOpen();
  const { layouts, known: isTold } = useLayouts();
  const plan = usePlan(`one ${of}`, file && planOf(file, picked), isTold ? firstOf(layouts, of) : FIRST);
  useAskAgain(Boolean(thing?.problem));
  const name = thing?.name ?? road?.name;
  const { figures, rest } = file ? saidOf(file) : { figures: [], rest: [] };
  const { held = null, issues = [], link = null, id = road?.key ?? asked } = thing ?? {};
  const issue = file && issueOf(file);
  const step = stepOf(road, picked);
  const at = { flow: plan.flow, kind: plan.at, road: road ?? undefined, step };
  const hasSteps = plan.flow !== "";
  // Which blocks there are, and how tall, depends on how its run went. The first time nothing says it before: they are drawn once it is known.
  const isRunKnown = useIsRunKnown(step);
  const [isFirst, setFirst] = useState(false);
  if (!isFirst && plan.flow === ANY) setFirst(true);
  if (isFirst && file && isRunKnown) setFirst(false);
  const error = hasSteps && plan.error && { step: <StepError key={plan.at} {...at} /> };
  const { main, beside } = useScreen({ screen: "entity", id, name: thing?.entity }, {
    blocks: {
      ...(hasSteps && { steps: <RoadSteps road={road ?? undefined} waiting={plan.steps} tries={triesOf(thing)} picked={plan.at} onPick={onPick} /> }),
      // Under a thumb what broke comes right after the steps.
      ...(slim && error),
      ...(hasSteps && plan.ran && { ran: <StepRun key={plan.at} {...at} calm={issue !== undefined} /> }),
      ...(!plan.described && hasSteps && { logs: <StepLogs key={plan.at} {...at} onOpen={(event) => open({ is: "event", id: event })} /> }),
      ...(plan.described && { story: <Story events={thing?.events} problem={thing?.problem} says={plan.says} ends={plan.ends} took={plan.took} /> }),
    },
    rail: { ...(!slim && error), facts: <Facts key={plan.at} at={at} id={id} label={plan.described ? up.label : ""} events={thing?.events} rest={file && rest} waiting={plan.facts} /> },
    onAsk: { ...(hasSteps && { source: <StepSource key={plan.at} {...at} /> }) },
  });
  const isStrip = (node: ReactNode) => isValidElement(node) && node.key === "steps";
  return (
    <>
      <ObjectHeader
        kind={plan.kind}
        tone={(road ? isBad(road) : held !== null) ? "bad" : undefined}
        name={name}
        mono={file && (!thing || name === id)}
        tag={!file ? plan.tag && <Hole w={104} as="tag" /> : road ? <RoadTag road={road} /> : held ? <Tag>{held.state === "held" ? `Blocked${held.worker ? ` by ${held.worker}` : ""}, ${say.since(0, held.for)}` : `Waiting ${say.since(0, held.for)}`}</Tag> : issues.length ? <Tag>{say.times(issues.length, "issue")}</Tag> : undefined}
        menu={file ? <ThingMenu of={{ is: "entity", of: thing?.entity ?? of, id }} isOpen kind="secondary">
          {road?.account && <MenuItem icon="open" onSelect={() => open({ is: "account", id: road.account, name: road.customer })}>Open customer</MenuItem>}
          {road && <MenuItem icon="open" onSelect={() => open({ is: "flow", id: road.process.id })}>Open flow</MenuItem>}
          <MenuItem icon="copy" onSelect={() => copyText(id)}>Copy id</MenuItem>
        </ThingMenu> : "waits"}
        actions={!file ? Array.from({ length: plan.acts }, (_, i) => <Hole key={i} w={i ? 90 : 128} as="control" />) : <>
          {link && <ButtonLink render={<a href={link} target="_blank" rel="noreferrer" />}>Open in your app</ButtonLink>}
          {issue && <ButtonLink kind="primary" render={<Go {...toOf({ is: "issue", id: issue })} />}>Open issue</ButtonLink>}
        </>}
        facts={plan.figures.length > 0 && (file ? <Figures label={of} figures={figures} /> : <Figures waiting label={of} figures={plan.figures} />)}
      />
      {plan !== FIRST && <>
        {main.filter(isStrip)}
        {!isFirst && plan.flow !== ANY && <Split label="Around it" rail={beside.length ? <Sheet fills><Parts>{beside}</Parts></Sheet> : null}><Sheet fills><Parts>{main.filter((node) => !isStrip(node))}</Parts></Sheet></Split>}
      </>}
    </>
  );
}

/** Of one that goes through no flow: when it was first spoken of, and last. */
const lastOf = (events: readonly Event[]) => (events.length ? [["First", say.at(events.at(-1)!.t, "full")] as const, ["Last", say.ago(events[0]!.t)] as const] : []);
/** Its id, what the app says of it that is no figure, then what is known of the step that is chosen. */
function Facts({ at, id, label, events = [], rest, waiting }: { events?: readonly Event[]; at: Parameters<typeof useStepFacts>[0]; id: string; label: string; rest?: readonly ShownFact[]; waiting: readonly string[] }) {
  const ofStep = useStepFacts(at);
  const called = label ? "Id" : "Key";
  const isKnown = rest !== undefined && (ofStep !== undefined || !at.road);
  const steps = usePlan(`facts of step ${at.kind} of ${at.flow}`, isKnown && ofStep ? ofStep.map(([name]) => name) : undefined, at.flow ? ["Started", "Took", "Release"] : []);
  return (
    <Block kind="file" title="Facts">
      {isKnown ? <Pairs rows={[[called, <Ident key="id">{id}</Ident>], ...rest.map((fact) => [fact.label, fact.hidden ? "Hidden" : fact.thing && fact.thing.id !== id ? <Thing {...fact.thing} /> : written(fact.value, fact)] as const), ...(ofStep ?? lastOf(events))]} /> : <Pairs waiting={[called, ...waiting, ...steps]} />}
    </Block>
  );
}
type Way = { of: string; id: string; up: { label: string; to: string; /** The button that goes there, when this one does not exist: "All orders". */ all: string }; picked?: string; onPick: (step: string) => void };
/**
 * The page of one of your things, asked for by what it is or by the flow it goes through. It is always read up to now, whatever period was chosen
 * on the page before: nothing here says a period, so its last steps would be missing without a word. `upOf`: the list it is one of, once it is known.
 */
export function ThingAt({ asks, upOf, ...way }: Way & { asks: Extra<typeof thingFileFn>["of"]; upOf?: (file: File) => string | undefined }) {
  const { custom } = useScope();
  const [now] = useState(() => Date.now());
  const asked = useScoped(thingFileFn, { of: asks, ...(custom && { from: now - 86_400_000, to: now }) });
  const up = { ...way.up, label: (asked.data && upOf?.(asked.data)) ?? way.up.label };
  const page = (file?: File) => <ThingFile {...way} up={up} file={file} />;
  const name = asked.data?.thing?.name ?? asked.data?.road?.name;
  return (
    <OrGone error={asked.error} name={way.id} up={way.up} to={way.up.to} all={way.up.all}>
      <PageName up={up}>{name === undefined ? way.id : shortOf(shortOf(name, up.label), spoken(way.of))}</PageName>
      <Answer of={asked} waiting={page()}>{page}</Answer>
    </OrGone>
  );
}
/** The app could not say what it is just now: the page asks again until it can. */
function useAskAgain(unsaid: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!unsaid) return;
    const timer = setInterval(() => void client.invalidateQueries({ queryKey: [keyOf(thingFileFn)] }), 5_000);
    return () => clearInterval(timer);
  }, [unsaid, client]);
}

/** What one line is about, in the words of the app: a route, a job, or the line itself. */
const nameOf = ({ kind, route, job, name, says }: Event) => route || job || (kind === "log" ? says || name : name || says);
const subjectOf = ({ issue, task, trace, id }: Event): Subject => (issue ? { is: "issue", id: issue } : task ? { is: "run", id: task } : trace ? { is: "trace", id: trace } : { is: "event", id });

const event = columnsOf<Event>();
/** To the second today, since that is what tells one line from the next. */
const momentOf = ({ t }: Event, today: string) => (say.day(t) === today ? say.clock(t, "second") : say.at(t, "full"));
function What({ of }: { of: Event }) {
  const [, method, path] = /^([A-Z]+) (\/.*)$/.exec(of.route) ?? [];
  if (path) return <Ident lead={method}>{path}</Ident>;
  return of.route || of.job ? <Ident>{of.route || of.job}</Ident> : <Read>{nameOf(of)}</Read>;
}
/** Why it did not work, or that it began again with this after something had ended it. */
const saidBy = ({ why, again }: Event) => why || (again ? "Began again" : "");
/** On a phone when it was and why it failed are one line under its name. */
const columnsFor = ({ says, ends, took }: Pick<Plan, "says" | "ends" | "took">, narrow: boolean, today: string, isToday: boolean): Columns<Event> => [
  ...(narrow ? [] : [event.accessor("t", { header: "At", cell: (cell) => <span className={css.quiet}>{momentOf(cell.row.original, today)}</span>, meta: { width: isToday ? "104px" : "132px", waits: "word" } })]),
  event.accessor(nameOf, { id: "what", header: "What", cell: (cell) => <What of={cell.row.original} />, meta: { width: "minmax(200px, 1.1fr)", phone: "minmax(0, 1fr)", waits: "name" } }),
  // Only when one of them has something to say of itself.
  ...(says || narrow ? [event.accessor(saidBy, { id: "why", header: "Said", cell: ({ row: { original } }) => <span className={css.quiet}>{narrow ? [momentOf(original, today), saidBy(original)].filter(Boolean).join(", ") : saidBy(original)}</span>, meta: { width: "minmax(132px, 1fr)", phone: "under", waits: "name" } })] : []),
  ...(ends ? [event.accessor("outcome", { header: "Ended", cell: (cell) => <End event={cell.row.original} />, meta: { width: "104px", phone: "92px", waits: "word" } })] : []),
  ...(took ? [event.accessor("ms", { header: "Took", cell: (cell) => (cell.getValue() && !cell.row.original.open ? say.length(cell.getValue()) : ""), meta: { width: "88px", align: "end", phone: false } })] : []),
];
function End({ event: { outcome, open, late, status } }: { event: Event }) {
  if (open) return <State tone={late ? "bad" : "quiet"}>{OPEN[open]}</State>;
  return outcome ? <State tone={outcome === "failed" ? "bad" : outcome === "succeeded" ? "good" : "quiet"}>{status > 0 ? String(status) : (ENDED[outcome] ?? outcome)}</State> : null;
}
const OPEN = { held: "Blocked", waiting: "Waiting", running: "Running", scheduled: "Planned" };
const ENDED: Record<string, string> = { succeeded: "Worked", failed: "Failed", skipped: "Skipped", denied: "Refused", aborted: "Stopped" };

function Story({ events, problem, says, ends, took }: { events?: Event[]; problem?: string } & Pick<Plan, "says" | "ends" | "took">) {
  const open = useOpen();
  const narrow = useNarrow();
  const today = say.day(useNow());
  const isToday = !events?.length || events.every(({ t }) => say.day(t) === today);
  const columns = useMemo(() => columnsFor({ says, ends, took }, narrow, today, isToday), [says, ends, took, narrow, today, isToday]);
  return (
    <Block kind="clock" title="Story" meta={problem ?? (events?.length ? say.count(events.length) : undefined)}>
      <Table label="Story" fit columns={columns} rows={events} rowId={(row) => row.id} onOpen={(id) => { const row = events?.find((each) => each.id === id); if (row) open(subjectOf(row)); }} empty="Nothing was sent about it in the last 30 days" />
    </Block>
  );
}
