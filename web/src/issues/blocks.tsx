import { cellsOf } from "@web/lib/cells.ts";
import { type ReactNode, useState } from "react";
import type { IssuePage } from "@server/api/issues.ts";
import { useOpen, Go } from "@web/lib/go.tsx";
import { at, count, share as percent, times } from "@web/lib/say.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Block, Button, ButtonLink, Code, type Columns, columnsOf, Feed, FeedItem, Field, Hole, Ident, Line, Lines, Meter, Name, Pairs, Read, Recorded, Squares, Stack, Table } from "../kit/index.ts";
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

type Frame = { name: string; path: string };
/** What ran when it broke, in your own code: the line that failed first, then what called it. */
export const framesOf = (stack: string) => stack.split("\n").slice(1).filter((line) => !/node_modules|node:/.test(line)).slice(0, 10).flatMap((line): Frame[] => {
  const found = line.trim().match(/^at (?:(.*?) \()?([^()]+?)\)?$/);
  return found ? [{ name: found[1] ?? "", path: found[2]! }] : [];
});
/** Whether Vigie can read the code, on how many lines it is shown, and how many frames stand under it. */
export function placeOf({ source, stack }: IssuePage) {
  const frames = framesOf(stack).length;
  if (source) return { source: true, lines: source.lines.length, frames: Math.max(0, frames - 1) };
  return { source: false, lines: frames || !stack ? 0 : stack.split("\n").length, frames };
}

/** What one opens an issue for: why, where the project says it, then the line that failed with the code around it, and what called it. */
export function Place({ issue, plan }: Of) {
  const links = useAddedLinks();
  const narrow = useNarrow();
  const [all, setAll] = useState(false);
  if (!issue) {
    const { cause, place: { source, frames, lines } } = plan;
    return cause.length + frames + lines > 0 && <Block kind="file" title="Stack">{cause.length > 0 && <Pairs waiting={cause} />}{lines > 0 && <Code lang={source ? "ts" : "text"} from={source ? 1 : undefined} waiting={lines} />}{frames > 0 && <Lines label="What called it" waiting={frames} />}</Block>;
  }
  const { source, stack, link } = issue;
  const facts = causeOf(issue);
  const frames = framesOf(stack);
  if (!facts.length && !stack && !source && !links) return null;
  const isWhole = all || (!source && !frames.length);
  return (
    <Block kind="file" title={stack || source ? "Stack" : "Cause"} footer={links} actions={
      <>
        {source && <Ident>{`${nameOfFile(source.path)}:${source.line}`}</Ident>}
        {stack && frames.length > 0 && <Button kind="quiet" onClick={() => setAll(!all)}>{all ? "Own frames" : "All frames"}</Button>}
        {link && <ButtonLink kind="quiet" render={<a href={link} target="_blank" rel="noreferrer" />}>Read more</ButtonLink>}
        {source?.url && <ButtonLink kind="quiet" render={<a href={source.url} target="_blank" rel="noreferrer" />}>Open file</ButtonLink>}
      </>
    }>
      {facts.length > 0 && <Pairs rows={facts} />}
      {source && <Code lang="ts" from={source.lines[0]?.n} hit={source.line}>{source.lines.map(({ text }) => text).join("\n")}</Code>}
      {isWhole ? stack && <Stack>{stack}</Stack> : frames.length > (source ? 1 : 0) && <div className={source ? css.frames : undefined}><Lines label="What called it">{frames.slice(source ? 1 : 0).map(({ name, path }, i) => <Line key={`${i} ${path}`} name={<Ident>{name || nameOfFile(path)}</Ident>} figure={<Ident>{narrow ? nameOfFile(path) : path}</Ident>} />)}</Lines></div>}
    </Block>
  );
}
const nameOfFile = (path: string) => path.slice(path.lastIndexOf("/") + 1);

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
    <Block kind="release" title={!issue ? <Hole w={88} /> : began ? "Since release" : "Releases"} meta={began && <Ident as="release">{began}</Ident>} actions={issue && <ButtonLink render={<Go {...(began ? toOf({ is: "release", name: began }) : { to: "/services/releases" })} />}>Open</ButtonLink>}>
      <Table label="Errors in each release" fit columns={known.shares ? RELEASES : NO_SHARE} rows={issue?.releases.slice(0, FEW)} rowId={(row) => row.version} onOpen={(name) => open({ is: "release", name })} empty="" />
    </Block>
  );
}

export function Common({ issue, plan }: Of) {
  if (issue ? !issue.common.length : !plan.common) return null;
  return (
    <Block kind="logs" title="Common attributes" meta="vs all runs">
      <Lines label="Fields the errors share, against the same work that went well" drawn waiting={issue ? undefined : plan.common}>
        {issue?.common.map(({ field, value, share, usual }) => <Line key={`${field} ${value}`} name={<span><Ident>{field}</Ident> <Recorded name={field}>{value}</Recorded></span>} figure={<><b>{percent(share)}</b> {`vs ${percent(usual)}`}</>} under={<Meter value={share} of={1} usual={usual} label={`${percent(share)} of the errors, ${percent(usual)} of the others`} />} />)}
      </Lines>
    </Block>
  );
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
      footer={(issue?.mayChange ?? true) && <form className={css.write} onSubmit={(event) => { event.preventDefault(); add(); }}><Field label="Note" hideLabel placeholder="Write a note" value={note} maxLength={2000} onValueChange={setNote} /><Button type="submit" working={acts.working}>Add</Button></form>}
    >
      {!issue ? <Feed waiting={plan.moments} /> : issue.timeline.length > 0 && <Moments of={all ? issue.timeline : issue.timeline.slice(0, SHOWN)} hot={issue.state !== null} />}
    </Block>
  );
}
export function Moments({ of, hot }: { of: IssuePage["timeline"]; /** It fails now. */ hot: boolean }) {
  const cells = cellsOf(of.map(({ errors = 0 }) => errors));
  return <Feed>{of.map((one, i) => <FeedItem key={`${one.at} ${i}`} at={at(one.at)} tone={one.who ? "act" : one.kind === "error" && hot ? "bad" : undefined}>{momentOf(one, cells, hot)}</FeedItem>)}</Feed>;
}
function momentOf({ who, says, note, errors }: IssuePage["timeline"][number], cells: (n: number) => number, hot: boolean): ReactNode {
  if (errors) return <span className={css.counted}><span><Read>{says}</Read></span><Squares of={Array<"bad" | "good">(cells(errors)).fill(hot ? "bad" : "good")} says={times(errors, "error")} isSaid /></span>;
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
