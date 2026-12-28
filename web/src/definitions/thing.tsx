import { Fragment, useEffect, useMemo } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { Event, ThingPage } from "@server/api/definitions.ts";
import type { RoadFile } from "@server/api/thing-file.ts";
import type { ShownFact } from "@server/definitions/shown.ts";
import { thingFileFn } from "@web/fns/processes.ts";
import { keyOf } from "@web/lib/api.ts";
import { useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import type { Subject } from "@web/lib/subject.ts";
import { PageName } from "@web/shell/bar.tsx";
import { isBad, linesOfSource, RanBlock, RoadBlock, roadFigures, RoadTag, SourceBlock, StepBlock, StepLogs } from "../flows/road.tsx";
import { Block, ButtonLink, columnsOf, type Figure, Figures, type FigureToCome, Hole, type Kind, Name, Named, ObjectHeader, Pairs, Read, State, Table, Tag, type Columns, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { Screen } from "../kit/slot.tsx";
import { Thing } from "./named.tsx";
import { written } from "@web/lib/write.ts";

export type File = { thing: ThingPage | null; road: RoadFile | null };
/** What the wait keeps of such things: which blocks they have, and how long each is. */
type Plan = { kind: Kind; tag: boolean; link: boolean; figures: FigureToCome[]; flow: string; title: string; at: string; source: number; facts: string[]; described: boolean; says: boolean };
const FIRST: Plan = { kind: "steps", tag: true, link: true, figures: ["", "", ""].map((label, i) => ({ id: String(i), label })), flow: "", title: "", at: "", source: 0, facts: [], described: true, says: false };

const shown = (fact: ShownFact) => (fact.hidden ? "Hidden" : written(fact.value, fact));
const isMeasured = ({ kind, value }: ShownFact) => kind === "money" || kind === "number" || kind === "duration" || kind === "reading" || kind === "time" || typeof value === "number" || (typeof value === "string" && /^\d{4}-\d\d-\d\dT/.test(value));

/** What the app says of it, each fact said once: amounts and moments are figures, a few words go in the header, and the rest is a block. */
function saidOf({ thing, road }: File) {
  // One without a value says nothing.
  const facts = (thing?.facts ?? []).filter(({ hidden, value }) => hidden || (value !== null && value !== ""));
  // Beside a road the words go in the header. Without one, three to six short facts make the row.
  const inRow = facts.length >= 3 && facts.length <= 6 && facts.every((fact) => shown(fact).length <= 32);
  const [measured, words] = road ? [facts.filter(isMeasured).slice(0, 3), facts.filter((fact) => !isMeasured(fact)).slice(0, 3)] : [inRow ? facts : [], []];
  const figures: Figure[] = [...measured.map((fact) => ({ id: fact.label, label: fact.label, value: shown(fact) })), ...(road ? roadFigures(road, !measured.length) : [])];
  // One figure alone makes no row.
  const few = figures.length < 2;
  return { figures: few ? [] : figures, words, rest: facts.filter((fact) => (few || !measured.includes(fact)) && !words.includes(fact)) };
}

const stepOf = (road: RoadFile | null | undefined, picked: string | undefined) => road?.steps.find(({ kind }) => kind === picked) ?? road?.steps[road.at];
function planOf(file: File, picked: string | undefined): Plan {
  const { thing, road } = file;
  const { figures, rest } = saidOf(file);
  const step = stepOf(road, picked);
  return {
    kind: road ? "steps" : "file", tag: road ? !road.ended : thing!.held !== null || thing!.issues.length > 0, link: Boolean(thing?.link),
    figures: figures.map(({ id, label, note }) => ({ id, label, ...(note && { note: true as const }) })), flow: road?.process.id ?? "", title: road?.process.title ?? "", at: step?.kind ?? "", source: linesOfSource(step),
    facts: rest.map(({ label }) => label), described: thing !== null, says: thing?.events.some(({ why }) => why) ?? false,
  };
}

/**
 * The page of one of your things, waiting or there: how far it got, what holds it, and all that happened to it, across requests, jobs and errors.
 * Without a definition of it, its road alone. `of`: what things of its kind share, "order", for the wait of the next one. `id`: how it is asked for, until its name is known.
 */
export function ThingFile({ file, of, id: asked, up, picked, onPick }: { file?: File; of: string; id: string; up: { label: string; to: string }; picked?: string; onPick: (step: string) => void }) {
  const { thing, road } = file ?? {};
  const slim = useSlim();
  const open = useOpen();
  const plan = usePlan(`one ${of}`, file && planOf(file, picked), FIRST);
  useAskAgain(Boolean(thing?.problem));
  const name = thing?.name ?? road?.name;
  const { figures, words, rest } = file ? saidOf(file) : { figures: [], words: [], rest: [] };
  const { held = null, issues = [], link = null, id = road?.key ?? asked } = thing ?? {};
  const bad = road ? isBad(road) : held !== null;
  const step = stepOf(road, picked);
  // The app says their name, Vigie knows their page.
  const whose = road?.account && road.customer ? <Name bare of={{ is: "account", id: road.account, name: road.customer }} /> : null;
  const at = { flow: plan.flow, kind: plan.at, road: road ?? undefined, step };
  // Beside the road, what there is to say of one step of it. Under a thumb it comes right after the road.
  const ofStep = plan.flow !== "" && {
    step: <StepBlock key={plan.at} {...at} />,
    ran: <RanBlock key={plan.at} {...at} />,
    ...(plan.source > 0 && { source: <SourceBlock step={step} flow={plan.flow} waiting={plan.source} /> }),
  };
  const facts = plan.facts.length > 0 && { facts: <Block kind="file" title="Facts">{file ? <Pairs rows={rest.map((fact) => [fact.label, fact.hidden ? "Hidden" : fact.thing && fact.thing.id !== id ? <Thing {...fact.thing} /> : written(fact.value, fact)])} /> : <Pairs waiting={plan.facts} />}</Block> };
  const rail = { ...(!slim && ofStep), ...facts };
  return (
    <>
      <PageName up={up}>{name === undefined ? asked : name.startsWith(`${up.label} `) ? name.slice(up.label.length + 1) : name}</PageName>
      <ObjectHeader
        kind={plan.kind}
        tone={bad ? "bad" : undefined}
        name={name}
        mono={file && (!thing || name === id)}
        tag={!file ? plan.tag && <Hole w={104} as="tag" /> : road ? <RoadTag road={road} /> : held ? <Tag>{held.state === "held" ? `Blocked${held.worker ? ` by ${held.worker}` : ""}, ${say.since(0, held.for)}` : `Waiting ${say.since(0, held.for)}`}</Tag> : issues.length ? <Tag>{say.times(issues.length, "issue")}</Tag> : undefined}
        actions={!file ? plan.link && <Hole w={128} as="control" /> : link && <ButtonLink render={<a href={link} target="_blank" rel="noreferrer" />}>Open in your app</ButtonLink>}
        facts={plan.figures.length > 0 && (file ? <Figures label={of} figures={figures} /> : <Figures waiting label={of} figures={plan.figures} />)}
      >
        {!file ? <Hole w={180} /> : words.length ? words.map((fact, i) => <Fragment key={fact.label}>{i > 0 && ", "}<span title={fact.label}>{fact.thing && !fact.hidden ? <Thing {...fact.thing} /> : whose && !fact.hidden && fact.value === road?.customer ? whose : shown(fact)}</span></Fragment>) : whose || road?.customer || (thing && name !== id && id)}
      </ObjectHeader>
      <Screen
        of={{ screen: "entity", id, name: thing?.entity }}
        label="Around it"
        blocks={{
          ...(plan.flow && { steps: <RoadBlock road={road ?? undefined} title={plan.title} picked={plan.at} onPick={onPick} /> }),
          ...(slim && ofStep),
          ...(!plan.described && plan.flow && { logs: <StepLogs key={plan.at} {...at} onOpen={(event) => open({ is: "event", id: event })} /> }),
          ...(plan.described && { story: <Story events={thing?.events} problem={thing?.problem} says={plan.says} /> }),
        }}
        rail={Object.keys(rail).length ? rail : undefined}
      />
    </>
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

const WHAT: Record<string, Kind> = { request: "service", task: "queue" };
/** What one line is about, in the words of the app: a route, a job, or the line itself. */
const nameOf = ({ kind, route, job, name, says }: Event) => route || job || (kind === "log" ? says || name : name || says);
const subjectOf = ({ issue, task, trace, id }: Event): Subject => (issue ? { is: "issue", id: issue } : task ? { is: "run", id: task } : trace ? { is: "trace", id: trace } : { is: "event", id });

const event = columnsOf<Event>();
/** To the second today, since that is what tells one line from the next. */
const momentOf = ({ t }: Event) => (say.day(t) === say.day(Date.now()) ? say.clock(t, "second") : say.at(t, "full"));
/** On a phone when it was and why it failed are one line under its name. */
const columnsFor = (says: boolean, narrow: boolean): Columns<Event> => [
  ...(narrow ? [] : [event.accessor("t", { header: "When", cell: (cell) => <Read>{momentOf(cell.row.original)}</Read>, meta: { width: "132px", waits: "word" } })]),
  event.accessor(nameOf, { id: "what", header: "What", cell: (cell) => <Named kind={cell.row.original.issue ? "issue" : (WHAT[cell.row.original.kind] ?? "logs")} bad={cell.row.original.outcome === "failed" || cell.row.original.late}>{cell.getValue()}</Named>, meta: { width: "minmax(232px, 1fr)", phone: "minmax(0, 1fr)", waits: "name" } }),
  // Only when one of them says why it did not work.
  ...(says || narrow ? [event.accessor("why", { header: "Said", ...(narrow && { cell: ({ row: { original } }) => [momentOf(original), original.why].filter(Boolean).join(", ") }), meta: { width: "minmax(132px, 2.4fr)", phone: "under" } })] : []),
  event.accessor("outcome", { header: "Ended", cell: (cell) => <End event={cell.row.original} />, meta: { width: "100px", phone: "92px" } }),
  event.accessor("ms", { header: "Took", cell: (cell) => (cell.getValue() && !cell.row.original.open ? say.length(cell.getValue()) : ""), meta: { width: "100px", align: "end", phone: false } }),
];
function End({ event: { outcome, open, late } }: { event: Event }) {
  if (open) return <State tone={late ? "bad" : "quiet"}>{OPEN[open]}</State>;
  return outcome ? <State tone={outcome === "failed" ? "bad" : outcome === "succeeded" ? "good" : "quiet"}>{ENDED[outcome] ?? outcome}</State> : null;
}
const OPEN = { held: "Blocked", waiting: "Waiting", running: "Running", scheduled: "Planned" };
const ENDED: Record<string, string> = { succeeded: "Worked", failed: "Failed", skipped: "Skipped", denied: "Refused", aborted: "Stopped" };

function Story({ events, problem, says }: { events?: Event[]; problem?: string; says: boolean }) {
  const open = useOpen();
  const narrow = useNarrow();
  const columns = useMemo(() => columnsFor(says, narrow), [says, narrow]);
  return (
    <Block kind="clock" title="Story" meta={problem ?? (events?.length ? say.count(events.length) : undefined)}>
      <Table label="Story" fit columns={columns} rows={events} rowId={(row) => row.id} onOpen={(id) => { const row = events?.find((each) => each.id === id); if (row) open(subjectOf(row)); }} empty="Nothing was sent about it in the last 30 days" />
    </Block>
  );
}
