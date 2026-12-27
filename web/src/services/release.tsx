import type { BrokenPage, ReleasePage, ReleaseRow } from "@server/api/releases.ts";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { Go } from "@web/lib/go.tsx";
import { count, length, rate, share } from "@web/lib/say.ts";
import { toOf, type Subject } from "@web/lib/subject.ts";
import { Block, Button, ButtonLink, Code, columnsOf, Hole, Ident, Legend, Measure, nameWidth, Pairs, shapeOf, Shares, sqlLines, Stack, StepArea, Table, Tag, type Columns, keepTime, lastTime } from "../kit/index.ts";
import { legendOf, present, spentOn } from "./parts.tsx";
import { providerOf } from "./provider.tsx";
import { Lines, linesOf } from "./route.tsx";
import css from "./release.module.css";
import { tidySql } from "./sql.ts";

export const releaseOf = (version: string) => ({ is: "release", name: version }) satisfies Subject;

type Judged = Pick<ReleaseRow, "now" | "unsure" | "silent"> & { broke: number };
/** What it broke, or why that is not known: never heard, out for too short a time, called too little. null: it broke nothing. */
export function verdictOf({ broke, silent, unsure }: Judged): string | null {
  if (broke) return `Broke ${count(broke)}`;
  if (silent) return "Not heard";
  if (!unsure) return null;
  return unsure.why === "early" ? `${unsure.minutes} of ${unsure.of} min` : "Too few requests";
}
/** Red while it runs. What an older one broke is history. */
export function VerdictTag({ of }: { of: Judged }) {
  return <Tag tone={of.broke && of.now ? "bad" : "quiet"}>{verdictOf(of) ?? "Broke nothing"}</Tag>;
}

const shareOf = ({ failed, calls }: { failed: number; calls: number }) => (calls ? failed / calls : 0);
const subjectOf = ({ kind, name, method }: Pick<BrokenPage, "kind" | "name" | "method">): Subject => (kind === "provider" ? providerOf(name) : kind === "job" ? { is: "job", name } : { is: "route", method, route: name });
const fileOf = ({ path, line }: { path: string; line: number }) => `${path.split("/").at(-1)}:${line}`;

/** The figure that moved, and what it was. */
function figureOf({ kind, failing, queries, before, after }: BrokenPage) {
  if (failing) return { value: share(shareOf(after)), label: "failed", was: before.calls ? share(shareOf(before)) : "" };
  if (queries) return { value: count(after.queries), label: kind === "job" ? "queries a run" : "queries a request", was: rate(before.queries) };
  return { value: length(after.p95), label: "p95", was: length(before.p95) };
}

/** What is behind it, as it is drawn: some lines of code, an answer in a few facts, or the parts of its time. */
type Cause = { is: "lines"; lang: "ts" | "sql"; lines: number } | { is: "facts"; names: string[] } | { is: "parts" };
/** So many letters on a line of code in a rail: what an error says goes on under itself. */
const RAIL = 48;
/** `short`: in a rail, where the code is under the figure and not beside it. */
function causeOf(one: BrokenPage, short: boolean, kept = ""): { head?: string; plan: Cause; drawn: ReactNode } | null {
  const { issue, statement, last, parts, source } = one;
  const place = statement?.place ?? one.place;
  const head = issue ? issue.title : place ? fileOf(place) : undefined;
  if (issue && !source) {
    const stack = issue.stack.split("\n").slice(0, short ? 4 : 6);
    return issue.stack ? { head, plan: { is: "lines", lang: "ts", lines: stack.length + (short ? Math.floor(stack[0]!.length / RAIL) : 0) }, drawn: <Stack>{stack.join("\n")}</Stack> } : null;
  }
  const written = issue || last ? source : statement?.source;
  if (written) return { head, plan: { is: "lines", lang: "ts", lines: linesOf(written, true) }, drawn: <Lines source={written} short /> };
  if (statement) { const sql = sqlLines(tidySql(statement.sql)); return { head, plan: { is: "lines", lang: "sql", lines: sql.split("\n").length }, drawn: <Code lang="sql">{sql}</Code> }; }
  if (last) {
    const says = last.says.replace(new RegExp(`^(?:HTTP )?${last.status || "HTTP"}\\s*`), "");
    const rows = [["Answer", last.why] as const, ...(says ? [["Says", <Ident key="says">{says}</Ident>] as const] : []), ...(short ? [] : [["Call", <Ident key="call" lead={last.call.startsWith("/") ? last.method : undefined}>{last.call}</Ident>] as const])];
    return { head, plan: { is: "facts", names: rows.map(([name]) => name) }, drawn: <Pairs of={kept} rows={rows} /> };
  }
  return parts && { head, plan: { is: "parts" }, drawn: <Halves parts={parts} /> };
}
const CauseToCome = ({ of, kept, lines }: { of: Cause; kept: string; /** So many the last time: a name that folds and a file that stays whole are counted only once they are drawn. */ lines?: number }) => (of.is === "lines" ? <Code lang={of.lang} waiting={lines ?? of.lines} /> : of.is === "facts" ? <Pairs of={kept} waiting={of.names} /> : <Halves />);

/** The page that says more of it: its error, its statement, or itself. */
function opensOf(one: BrokenPage): { of: Subject; says: string } {
  if (one.issue) return { of: { is: "issue", id: one.issue.fp }, says: "Open issue" };
  return one.statement ? { of: { is: "query", hash: one.statement.hash }, says: "Open query" } : { of: subjectOf(one), says: "Open" };
}

const titleOf = ({ kind, method, label }: BrokenPage) => (kind === "provider" ? label : `${method} ${label}`.trim());
const widthOf = (text: string) => nameWidth(text) ?? Math.round(text.length * 6.6);
/** One thing a release broke, for the next wait. `title` and `head`: how wide they are, since on a phone what does not fit beside the name goes under it. */
export type BrokenPlan = { kind: BrokenPage["kind"]; title: number; head: number; opens: string; cause: Cause | null };
export function brokenPlan(one: BrokenPage, short: boolean): BrokenPlan {
  const cause = causeOf(one, short);
  return { kind: one.kind, title: widthOf(titleOf(one)), head: short ? 0 : Math.min(480, widthOf(cause?.head ?? "")), opens: opensOf(one).says, cause: cause?.plan ?? null };
}
const KIND = { route: "service", job: "queue", provider: "provider" } as const;

/** One thing it broke: the code or the answer behind it, beside the figure that moved. */
export function Broken({ nth, one, plan, now, short = false }: { /** Which of them it is. */ nth: number; /** Left out while it is on its way. */ one: BrokenPage | undefined; plan: BrokenPlan; now: boolean; short?: boolean }) {
  const place = useRef<HTMLDivElement>(null);
  const kept = `code of ${short ? "a rail" : "a page"} ${nth}`;
  useEffect(() => { const code = one && place.current?.querySelector("pre"); if (code) keepTime(kept, linesIn(code)); });
  if (!one) return <Block kind={KIND[plan.kind]} title={<Hole w={plan.title} />} meta={plan.head > 0 ? <Hole w={plan.head} /> : undefined} under actions={<Button kind="quiet" disabled>{plan.opens}</Button>}><Sides isShort={short} cause={plan.cause && <CauseToCome of={plan.cause} kept={kept} lines={lastTime(kept)} />}><Measure />{!short && <StepArea waiting height={88} />}</Sides></Block>;
  const { value, label, was } = figureOf(one);
  const cause = causeOf(one, short, kept);
  const subject = subjectOf(one);
  const opens = opensOf(one);
  return (
    <Block
      kind={shapeOf(subject)} tone={now && (one.failing || one.queries) ? "bad" : undefined} title={one.kind === "provider" ? one.label : <Ident>{titleOf(one)}</Ident>} link={<Go {...toOf(subject)} />}
      tag={one.failing && one.queries && !short ? <Tag tone={now ? "bad" : "quiet"}>{`${count(one.after.queries)} queries`}</Tag> : undefined} meta={short ? undefined : cause?.head} under
      actions={<ButtonLink kind="quiet" render={<Go {...toOf(opens.of)} />}>{opens.says}</ButtonLink>}
    >
      <Sides place={place} isShort={short} cause={cause?.drawn}><Measure value={value} label={label} aside={was ? `was ${was}` : "new with it"} />{!short && <StepArea values={one.series} height={88} />}</Sides>
    </Block>
  );
}
/** How many lines it takes as it is drawn, those that go on under themselves with it. */
function linesIn(code: HTMLElement) {
  const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(code);
  return Math.max(1, Math.round((code.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom)) / parseFloat(lineHeight)));
}
/** Why, beside how much. In a rail, under it. */
function Sides({ place, isShort, cause, children }: { place?: RefObject<HTMLDivElement | null>; isShort: boolean; cause: ReactNode; children: ReactNode }) {
  if (isShort) return <>{children}<div ref={place}>{cause}</div></>;
  return <div className={css.twin}>{cause && <div ref={place}>{cause}</div>}<div>{children}</div></div>;
}

type Half = { id: string; parts: NonNullable<BrokenPage["parts"]>["before"] };
const wholeOf = ({ code, database, provider, cache }: Half["parts"]) => code + database + provider + cache;
const half = columnsOf<Half>();
/** Where the time of a call went, before and since. */
function Halves({ parts }: { parts?: NonNullable<BrokenPage["parts"]> }) {
  const top = parts && Math.max(wholeOf(parts.before), wholeOf(parts.after));
  const columns: Columns<Half> = [
    half.accessor("id", { header: "", enableSorting: false, meta: { width: "76px", waits: "word" } }),
    half.accessor("parts", { header: parts ? () => <Legend else="Time" of={legendOf(present([parts.before, parts.after]))} /> : "Time", enableSorting: false, cell: (cell) => <Shares parts={spentOn(cell.getValue())} of={top} format={length} />, meta: { width: "minmax(80px, 1fr)", waits: "bar" } }),
    half.accessor(({ parts: each }) => wholeOf(each), { id: "took", header: "", enableSorting: false, cell: (cell) => length(cell.getValue()), meta: { width: "84px", align: "end" } }),
  ];
  return <Table label="Before and since" fit columns={columns} rows={parts && [{ id: "Before", parts: parts.before }, { id: "Since", parts: parts.after }]} rowId={({ id }) => id} empty="" />;
}

export type Moved = { id: string; name: ReactNode; before: string; after: string };
const moved = columnsOf<Moved>();
const MOVED: Columns<Moved> = [
  moved.accessor("name", { header: "", enableSorting: false, cell: (cell) => cell.getValue(), meta: { width: "minmax(120px, 1fr)", waits: "name" } }),
  moved.accessor("before", { header: "Before", enableSorting: false, meta: { width: "84px", align: "end" } }),
  moved.accessor("after", { header: "Since", enableSorting: false, meta: { width: "84px", align: "end" } }),
];
/** Some figures, before a release and since. */
export const BeforeSince = ({ label, rows, onOpen }: { label: string; rows: Moved[] | undefined; onOpen?: (id: string) => void }) => <Table label={label} fit columns={MOVED} rows={rows} rowId={({ id }) => id} onOpen={onOpen} empty="" />;

/** The figures of all its calls, before and since. null: nobody called on either side. */
export function allCallsOf({ before, after, from, at, to }: ReleasePage): Moved[] | null {
  if (!before && !after) return null;
  type Side = NonNullable<typeof before>;
  const line = (name: string, say: (side: Side, minutes: number) => string): Moved => ({ id: name, name, before: before ? say(before, (at - from) / 60_000) : "", after: after ? say(after, (to - at) / 60_000) : "" });
  return [
    line("Requests a minute", ({ calls }, minutes) => rate(calls / Math.max(1, minutes))),
    line("Failed", (side) => share(shareOf(side))),
    line("p95", ({ p95 }) => length(p95)),
    ...(before?.queries || after?.queries ? [line("Queries a request", ({ queries }) => rate(queries))] : []),
  ];
}

/** Three names, then how many more. */
const named = (all: readonly string[]) => (all.length > 4 ? <span title={all.join("\n")}>{`${all.slice(0, 3).join(", ")} and ${all.length - 3} more`}</span> : all.join(", "));
type Fact = readonly [name: string, value: ReactNode, to?: Subject];
export function factsOf({ version, commit, commitUrl, branch, services, previous }: ReleasePage): Fact[] {
  // A release named after its commit is written as in the title, letter for letter.
  const same = commit.startsWith(version);
  const written = <span title={commit}><Ident as="release">{same ? version : commit}</Ident></span>;
  return [
    ...(same ? [] : [["Version", <Ident key="version" as="release">{version}</Ident>] as const]),
    ...(commit ? [["Commit", commitUrl ? <a key="commit" href={commitUrl} target="_blank" rel="noreferrer">{written}</a> : written] as const] : []),
    ...(branch ? [["Branch", <Ident key="branch">{branch}</Ident>] as const] : []),
    ["Runs in", named(services)],
    ...(previous === null ? [] : [["Before it", <Ident key="previous" as="release">{previous}</Ident>, releaseOf(previous)] as const]),
  ];
}
export function MadeBy({ page, waiting }: { page: ReleasePage | undefined; /** The names of what it says. */ waiting: readonly string[] }) {
  if (!page) return <Block kind="person" title={<Hole w={88} />}><Pairs waiting={waiting} /></Block>;
  const { by, url, source } = page;
  return <Block kind={by ? "person" : "release"} title={by || "Release"} actions={url && <ButtonLink kind="quiet" render={<a href={url} target="_blank" rel="noreferrer" />}>{source || "Build"}</ButtonLink>}><Pairs rows={factsOf(page)} /></Block>;
}
