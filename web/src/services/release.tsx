import type { BrokenPage, ReleasePage, ReleaseRow } from "@server/api/releases.ts";
import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { Go } from "@web/lib/go.tsx";
import { at as when, count, length, rate, share } from "@web/lib/say.ts";
import { toOf, type Subject } from "@web/lib/subject.ts";
import { Block, Button, ButtonLink, Chart, ChartGroup, Code, columnsOf, Hole, Ident, Legend, Measure, nameWidth, Pairs, shapeOf, Shares, sqlLines, Stack, Table, Tag, type Columns, keepTime, lastTime } from "../kit/index.ts";
import { legendOf, present, spentOn } from "./parts.tsx";
import { providerOf } from "./provider.tsx";
import { Lines, linesOf } from "./lines.tsx";
import { wholeOf } from "./said.ts";
import css from "./release.module.css";
import { tidySql } from "./tidy-sql.ts";

export const releaseOf = (version: string) => ({ is: "release", name: version }) satisfies Subject;

type Judged = Pick<ReleaseRow, "now" | "unsure" | "silent"> & { broke: number };
/** What it broke, or why that is not known: never heard, out for too short a time, called too little. null: it broke nothing. */
function verdictOf({ broke, silent, unsure }: Judged): string | null {
  if (broke) return `Broke ${count(broke)}`;
  if (silent) return "Not heard";
  if (!unsure) return null;
  return unsure.why === "early" ? `${unsure.minutes} of ${unsure.of} min` : "Too few requests";
}
/** Red while it runs. What an older one broke is history. */
export function VerdictTag({ of }: { of: Judged }) {
  return <Tag tone={of.broke && of.now ? "bad" : "quiet"}>{verdictOf(of) ?? "Broke nothing"}</Tag>;
}
/** The same on its row of the list, where only what it broke is said, or that it is the one that runs. */
export const inListOf = ({ broke, now }: Pick<Judged, "broke" | "now">) => (broke ? { tone: now ? "bad" : "quiet", says: `Broke ${count(broke)}` } as const : now ? { tone: "good", says: "Live" } as const : null);

const shareOf = ({ failed, calls }: { failed: number; calls: number }) => (calls ? failed / calls : 0);
export const subjectOf = ({ kind, name, method }: Pick<BrokenPage, "kind" | "name" | "method">): Subject => (kind === "provider" ? providerOf(name) : kind === "job" ? { is: "job", name } : { is: "route", method, route: name });
const fileOf = ({ path, line }: { path: string; line: number }) => `${path.split("/").at(-1)}:${line}`;

/** The figure that moved, what it was, and the two as amounts to draw. */
export function figureOf({ kind, failing, queries, before, after }: BrokenPage) {
  if (failing) return { value: share(shareOf(after)), label: "failed", was: before.calls ? share(shareOf(before)) : "", sides: [shareOf(before), shareOf(after)] as const, format: share };
  if (queries) return { value: count(after.queries), label: kind === "job" ? "queries a run" : "queries a request", was: rate(before.queries), sides: [before.queries, after.queries] as const, format: rate };
  return { value: length(after.p95), label: "p95", was: length(before.p95), sides: [before.p95, after.p95] as const, format: length };
}

/** What is behind it, as it is drawn: some lines of code, an answer in a few facts, or the parts of its time. */
type Cause = { is: "lines"; lang: "ts" | "sql"; lines: number } | { is: "facts"; names: string[] } | { is: "parts" };
function causeOf(one: BrokenPage, kept = ""): { head?: string; plan: Cause; drawn: ReactNode } | null {
  const { issue, statement, last, parts, source } = one;
  const place = statement?.place ?? one.place;
  const head = issue ? issue.title : place ? fileOf(place) : undefined;
  if (issue && !source) {
    const stack = issue.stack.split("\n").slice(0, 6);
    return issue.stack ? { head, plan: { is: "lines", lang: "ts", lines: stack.length }, drawn: <Stack>{stack.join("\n")}</Stack> } : null;
  }
  const written = issue || last ? source : statement?.source;
  if (written) return { head, plan: { is: "lines", lang: "ts", lines: linesOf(written, true) }, drawn: <Lines source={written} short /> };
  if (statement) { const sql = sqlLines(tidySql(statement.sql)); return { head, plan: { is: "lines", lang: "sql", lines: sql.split("\n").length }, drawn: <Code lang="sql">{sql}</Code> }; }
  if (last) {
    const says = last.says.replace(new RegExp(`^(?:HTTP )?${last.status || "HTTP"}\\s*`), "");
    const rows = [["Answer", last.why] as const, ...(says ? [["Says", <Ident key="says">{says}</Ident>] as const] : []), ["Call", <Ident key="call" lead={last.call.startsWith("/") ? last.method : undefined}>{last.call}</Ident>] as const];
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
export function brokenPlan(one: BrokenPage): BrokenPlan {
  const cause = causeOf(one);
  return { kind: one.kind, title: widthOf(titleOf(one)), head: Math.min(480, widthOf(cause?.head ?? "")), opens: opensOf(one).says, cause: cause?.plan ?? null };
}
const KIND = { route: "service", job: "queue", provider: "provider" } as const;

const TWO_HOURS = 7_200_000;
/** One thing it broke: the code or the answer behind it, beside the figure that moved, over the hour before and the hour since. */
export function Broken({ nth, one, plan, page }: { /** Which of them it is. */ nth: number; /** Left out while it is on its way. */ one: BrokenPage | undefined; plan: BrokenPlan; page: ReleasePage | undefined }) {
  const place = useRef<HTMLDivElement>(null);
  const kept = `code of a page ${nth}`;
  useEffect(() => { const code = one && place.current?.querySelector("pre"); if (code) keepTime(kept, linesIn(code)); });
  const drawn = { title: "What it broke, over time", kind: "steps", height: 132, quiet: true, names: "all" } as const;
  if (!one || !page) return <Block kind={KIND[plan.kind]} title={<Hole w={plan.title} />} meta={plan.head > 0 ? <Hole w={plan.head} /> : undefined} under actions={<Button kind="quiet" disabled>{plan.opens}</Button>}><Sides cause={plan.cause && <CauseToCome of={plan.cause} kept={kept} lines={lastTime(kept)} />}><Measure /><ChartGroup period={[0, TWO_HOURS]}><Chart waiting {...drawn} /></ChartGroup></Sides></Block>;
  const { value, label, was, format } = figureOf(one);
  const cause = causeOf(one, kept);
  const subject = subjectOf(one);
  const opens = opensOf(one);
  const isBad = page.now && (one.failing || one.queries);
  return (
    <Block
      kind={shapeOf(subject)} tone={isBad ? "bad" : undefined} title={one.kind === "provider" ? one.label : <Ident>{titleOf(one)}</Ident>} link={<Go {...toOf(subject)} />}
      tag={one.failing && one.queries ? <Tag tone={page.now ? "bad" : "quiet"}>{`${count(one.after.queries)} queries`}</Tag> : undefined} meta={cause?.head} under
      actions={<ButtonLink render={<Go {...toOf(opens.of)} />}>{opens.says}</ButtonLink>}
    >
      <Sides place={place} cause={cause?.drawn}>
        <Measure value={value} label={label} aside={was ? `was ${was}` : "new with it"} />
        <ChartGroup period={[page.start, page.start + page.series.p95.length * page.step]} events={[{ at: page.at, label: "Out" }]}>
          <Chart {...drawn} start={page.start} step={page.step} format={format} max={one.failing ? wholeOf(one.series) : undefined} series={[{ id: "it", label, tone: isBad ? "bad" : 1, values: one.series, fill: true }]} />
        </ChartGroup>
      </Sides>
    </Block>
  );
}
/** How many lines it takes as it is drawn, those that go on under themselves with it. */
function linesIn(code: HTMLElement) {
  const { lineHeight, paddingTop, paddingBottom } = getComputedStyle(code);
  return Math.max(1, Math.round((code.clientHeight - parseFloat(paddingTop) - parseFloat(paddingBottom)) / parseFloat(lineHeight)));
}
/** Why, beside how much. */
function Sides({ place, cause, children }: { place?: RefObject<HTMLDivElement | null>; cause: ReactNode; children: ReactNode }) {
  return <div className={css.twin}>{cause && <div ref={place}>{cause}</div>}<div>{children}</div></div>;
}

type Half = { id: string; parts: NonNullable<BrokenPage["parts"]>["before"] };
const timeOf = ({ code, database, provider, cache }: Half["parts"]) => code + database + provider + cache;
const half = columnsOf<Half>();
/** Where the time of a call went, before and since. */
function Halves({ parts }: { parts?: NonNullable<BrokenPage["parts"]> }) {
  const top = parts && Math.max(timeOf(parts.before), timeOf(parts.after));
  const columns: Columns<Half> = [
    half.accessor("id", { header: "", enableSorting: false, meta: { width: "76px", waits: "word" } }),
    half.accessor("parts", { header: parts ? () => <Legend else="Time" of={legendOf(present([parts.before, parts.after]))} /> : "Time", enableSorting: false, cell: (cell) => <Shares parts={spentOn(cell.getValue())} of={top} format={length} />, meta: { width: "minmax(80px, 1fr)", waits: "bar" } }),
    half.accessor(({ parts: each }) => timeOf(each), { id: "took", header: "", enableSorting: false, cell: (cell) => length(cell.getValue()), meta: { width: "84px", align: "end" } }),
  ];
  return <Table label="Before and since" fit columns={columns} rows={parts && [{ id: "Before", parts: parts.before }, { id: "Since", parts: parts.after }]} rowId={({ id }) => id} empty="" />;
}

/** Three names, then how many more. */
export const named = (all: readonly string[]) => (all.length > 4 ? <span title={all.join("\n")}>{`${all.slice(0, 3).join(", ")} and ${all.length - 3} more`}</span> : all.join(", "));
type Fact = readonly [name: string, value: ReactNode, to?: Subject];
/** Who made it, and those before and after it. */
export function wentOut({ at, by, commit, commitUrl, version, previous, next }: ReleasePage): Fact[] {
  const written = commit && <span title={commit}><Ident as="release">{commit.startsWith(version) ? version : commit}</Ident></span>;
  return [
    ["At", when(at, "full")],
    ...(by ? [["By", by] as const] : []),
    ...(commit ? [["Commit", commitUrl ? <a key="commit" href={commitUrl} target="_blank" rel="noreferrer">{written}</a> : written] as const] : []),
    ...(previous === null ? [] : [["Before it", <Ident key="previous" as="release">{previous}</Ident>, releaseOf(previous)] as const]),
    ...(next === null ? [] : [["After it", <Ident key="next" as="release">{next}</Ident>, releaseOf(next)] as const]),
  ];
}
