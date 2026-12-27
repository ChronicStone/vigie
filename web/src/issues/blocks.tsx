import { type ReactNode, useState } from "react";
import type { IssuePage } from "@server/api/issues.ts";
import { useOpen, Go } from "@web/lib/go.tsx";
import { at, count, share as percent } from "@web/lib/say.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Block, Button, ButtonLink, Code, type Columns, columnsOf, Feed, FeedItem, Field, Hole, Ident, Name, Pairs, Read, Stack, Table } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { useAddedLinks } from "../kit/slot.tsx";
import type { IssueActs } from "./act.tsx";
import { beganWith } from "./brief.ts";
import css from "./issues.module.css";
import type { Plan } from "./plan.ts";

const FEW = 5;
/** What a block about an issue is given: the issue, or what the last page had while this one is on its way. */
export type Of = { issue: IssuePage; plan?: undefined } | { issue?: undefined; plan: Plan };

/** What Vigie was told about it, by the name of each fact. */
export const causeOf = ({ why, fix }: Pick<IssuePage, "why" | "fix">) => [Boolean(why) && (["Why", why] as const), Boolean(fix) && (["What to do", fix] as const)].filter((fact) => fact !== false);
/** A block named Cause, never a sentence in a heading. */
export function Cause({ issue, plan }: Of) {
  const links = useAddedLinks();
  if (!issue) return plan.cause.length > 0 && <Block kind="issue" title="Cause"><Pairs waiting={plan.cause} /></Block>;
  const facts = causeOf(issue);
  if (!facts.length) return null;
  return <Block kind="issue" title="Cause" footer={links} actions={issue.link && <ButtonLink kind="quiet" render={<a href={issue.link} target="_blank" rel="noreferrer" />}>Read more</ButtonLink>}><Pairs rows={facts} /></Block>;
}

const own = (stack: string) => stack.split("\n").filter((line, i) => i === 0 || !/node_modules|node:/.test(line));
const linesIn = ({ source, stack }: Pick<IssuePage, "source" | "stack">, short: boolean) => (source ? source.lines.filter(({ n }) => !short || Math.abs(n - source.line) <= 2) : []).length || (stack ? (short ? own(stack).slice(0, 4) : stack.split("\n")).length : 0);
/** Whether Vigie can read the code, and on how many lines it is shown. */
export const placeOf = (issue: IssuePage) => ({ source: issue.source !== null, whole: linesIn(issue, false), short: linesIn(issue, true), frames: issue.source !== null && framesOf(issue.stack).length > 0 });

/** The line that failed when Vigie can read the code, the stack otherwise. */
export function Place({ issue, plan, short = false }: Of & { short?: boolean }) {
  const narrow = useNarrow();
  if (!issue) {
    const { source, frames, [short ? "short" : "whole"]: lines } = plan.place;
    return lines > 0 && <Block kind="file" title={source ? <Hole w={150} /> : "Stack"}><Code lang={source ? "ts" : "text"} from={source ? 1 : undefined} waiting={lines} />{!short && frames && <Frames />}</Block>;
  }
  const { source, stack } = issue;
  if (!source) return stack ? <Block kind="file" title="Stack"><Stack>{short ? own(stack).slice(0, 4).join("\n") : stack}</Stack></Block> : null;
  const lines = short ? source.lines.filter(({ n }) => Math.abs(n - source.line) <= 2) : source.lines;
  const frames = framesOf(stack);
  return (
    <Block kind="file" title={<Ident>{`${short || narrow ? source.path.slice(source.path.lastIndexOf("/") + 1) : source.path}:${source.line}`}</Ident>} actions={source.url && <ButtonLink kind="quiet" render={<a href={source.url} target="_blank" rel="noreferrer" />}>Open file</ButtonLink>}>
      <Code lang="ts" from={lines[0]?.n} hit={source.line}>{lines.map(({ text }) => text).join("\n")}</Code>
      {!short && frames.length > 0 && <Frames rows={frames} />}
    </Block>
  );
}

type Frame = { name: string; path: string };
/** What called the line above it, in your own code. */
const framesOf = (stack: string) => own(stack).slice(2, 10).flatMap((line): Frame[] => {
  const found = line.trim().match(/^at (?:(.*?) \()?([^()]+?)\)?$/);
  return found ? [{ name: found[1] ?? "", path: found[2]! }] : [];
});
const frame = columnsOf<Frame>();
const FRAMES: Columns<Frame> = [
  frame.accessor("name", { header: "Function", meta: { width: "minmax(120px, 1fr)" } }),
  frame.accessor("path", { header: "File", meta: { width: "minmax(180px, 2fr)", waits: "name" } }),
];
const Frames = ({ rows }: { rows?: Frame[] }) => <Table label="What called it" bare fit columns={FRAMES} rows={rows} rowId={(one) => `${one.name} ${one.path}`} empty="" />;

type Release = IssuePage["releases"][number];
/** A page only sends its errors: how often it works is not known, nor for what it is merged with. */
const shareOf = ({ runs, errors }: Release) => (runs >= errors && runs > 0 ? errors / runs : null);
const release = columnsOf<Release>();
const RELEASES: Columns<Release> = [
  release.accessor("version", { header: "Release", enableSorting: false, cell: (cell) => <Name of={{ is: "release", name: cell.getValue() }} plain bare />, meta: { width: "minmax(90px, 1fr)" } }),
  release.accessor("at", { header: "Live", enableSorting: false, cell: (cell) => at(cell.getValue()), meta: { width: "76px", align: "end" } }),
  release.accessor("errors", { header: "Errors", enableSorting: false, cell: (cell) => count(cell.getValue()), meta: { width: "80px", align: "end" } }),
  release.accessor((row) => shareOf(row) ?? 0, { id: "share", header: "Fails", enableSorting: false, cell: ({ row }) => { const share = shareOf(row.original); return share === null ? "" : percent(share); }, meta: { width: "80px", align: "end" } }),
];
const NO_SHARE = RELEASES.slice(0, -1);
/** Whether how often each release fails is known. */
export const releasesOf = ({ releases }: IssuePage) => (releases.length ? { shares: releases.some((one) => shareOf(one) !== null) } : null);
export function Releases({ issue, plan }: Of) {
  const open = useOpen();
  const known = issue ? releasesOf(issue) : plan.releases;
  if (!known) return null;
  const began = issue && beganWith(issue);
  return (
    <Block kind="release" title={!issue ? <Hole w={88} /> : began ? "Since release" : "Releases"} meta={began && <Ident as="release">{began}</Ident>} actions={issue && <ButtonLink kind="quiet" render={<Go {...(began ? toOf({ is: "release", name: began }) : { to: "/services/releases" })} />}>Open</ButtonLink>}>
      <Table label="Errors in each release" fit columns={known.shares ? RELEASES : NO_SHARE} rows={issue?.releases.slice(0, FEW)} rowId={(row) => row.version} onOpen={(name) => open({ is: "release", name })} empty="" />
    </Block>
  );
}

type Shared = IssuePage["common"][number];
const shared = columnsOf<Shared>();
const SHARED: Columns<Shared> = [
  shared.accessor("field", { header: "Field", enableSorting: false, meta: { width: "minmax(110px, 3fr)" } }),
  shared.accessor("value", { header: "Value", enableSorting: false, meta: { width: "minmax(80px, 2fr)", waits: "word" } }),
  shared.accessor("share", { header: "Errors", enableSorting: false, cell: (cell) => percent(cell.getValue()), meta: { width: "68px", align: "end" } }),
  shared.accessor("usual", { header: "Others", enableSorting: false, cell: (cell) => percent(cell.getValue()), meta: { width: "76px", align: "end" } }),
];
export function Common({ issue, plan }: Of) {
  if (issue ? !issue.common.length : !plan.common) return null;
  return <Block kind="logs" title="What they share"><Table label="Fields the errors share, against the same work that went well" fit columns={SHARED} rows={issue?.common} rowId={(row) => `${row.field} ${row.value}`} empty="" /></Block>;
}

type Customer = IssuePage["customers"][number];
const customer = columnsOf<Customer>();
const subjectOf = ({ person, id, name }: Customer): Subject => ({ is: person ? "person" : "account", id, name });
const CUSTOMERS: Columns<Customer> = [
  customer.accessor("name", { header: "Customer", enableSorting: false, cell: ({ row: { original } }) => <Name of={subjectOf(original)} plain bare />, meta: { width: "minmax(120px, 1fr)" } }),
  customer.accessor("n", { header: "Errors", enableSorting: false, cell: (cell) => count(cell.getValue()), meta: { width: "76px", align: "end" } }),
  customer.accessor("last", { header: "Last", enableSorting: false, cell: (cell) => at(cell.getValue()), meta: { width: "84px", align: "end" } }),
];
export function Customers({ issue, plan }: Of) {
  const open = useOpen();
  const [all, setAll] = useState(false);
  if (issue ? !issue.customers.length : !plan.customers) return null;
  const more = issue && issue.customers.length > FEW;
  return (
    <Block kind="person" title="Customers" meta={issue && count(issue.customersHit)} actions={more && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Fewer" : "All"}</Button>}>
      <Table label="Customers hit" fit columns={CUSTOMERS} rows={all ? issue?.customers : issue?.customers.slice(0, FEW)} rowId={(row) => row.id} onOpen={(id) => { const one = issue?.customers.find((each) => each.id === id); if (one) open(subjectOf(one)); }} empty="" />
    </Block>
  );
}

const ICON = { release: "release", error: "issue", message: "message", person: "person", agent: "agent" } as const;
const SHOWN = 7;
export const momentsOf = ({ timeline }: IssuePage) => Math.min(SHOWN, timeline.length);
/** What happened to it, and what people wrote about it. */
export function History({ issue, plan, acts }: Of & { acts: IssueActs }) {
  const [note, setNote] = useState("");
  const [all, setAll] = useState(false);
  const add = () => { if (issue && note.trim()) acts.note(note.trim(), () => setNote("")); };
  return (
    <Block
      kind="clock"
      title="Timeline"
      actions={issue && issue.timeline.length > SHOWN && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Fewer" : "All"}</Button>}
      ruled
      footer={<form className={css.write} onSubmit={(event) => { event.preventDefault(); add(); }}><Field label="Note" hideLabel placeholder="Write a note" value={note} maxLength={2000} onValueChange={setNote} /><Button type="submit" working={acts.working}>Add</Button></form>}
    >
      {!issue ? <Feed waiting={plan.moments} /> : issue.timeline.length > 0 && <Moments of={all ? issue.timeline : issue.timeline.slice(0, SHOWN)} hot={issue.state !== null} />}
    </Block>
  );
}
export const Moments = ({ of, hot }: { of: IssuePage["timeline"]; /** It fails now. */ hot: boolean }) => <Feed>{of.map((one, i) => <FeedItem key={`${one.at} ${i}`} at={at(one.at)} by={one.who} kind={ICON[one.kind]} bad={one.kind === "error" && hot}>{momentOf(one)}</FeedItem>)}</Feed>;
function momentOf({ who, says, note }: IssuePage["timeline"][number]): ReactNode {
  if (!who) return <Read>{says}</Read>;
  return <><b>{who}</b> {note && says === "Commented" ? note : <>{did(says)}{note && `: ${note}`}</>}</>;
}
/** After a name: "set the priority to high". */
const did = (says: string) => (says === "Priority removed" ? "removed the priority" : says.replace(/^Priority set to /, "Set the priority to ").replace(/^./, (first) => first.toLowerCase()));

/** Where it happened: a job, a route, or what the app called it. */
export function whereOf({ kind, work }: Pick<IssuePage, "kind" | "work">): Subject | undefined {
  if (kind === "queue") return { is: "job", name: work };
  const [method = "", route] = work.split(" ");
  return route?.startsWith("/") ? { is: "route", method, route } : undefined;
}
export function Where({ issue }: { issue: Pick<IssuePage, "kind" | "work"> }) {
  const of = whereOf(issue);
  return of ? <Name of={of} bare inline /> : <Read>{issue.work}</Read>;
}
