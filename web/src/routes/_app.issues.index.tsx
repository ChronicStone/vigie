import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { IssuePage, IssueRow } from "@server/api/issues.ts";
import { issueListFn, issuePageFn } from "@web/fns/issues.ts";
import { useScoped } from "@web/lib/api.ts";
import { useAddress } from "@web/lib/address.ts";
import { Go, useOpen, useZoom } from "@web/lib/go.tsx";
import { count, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { HandOver, MoreActs, NextStep, useIssueActs } from "../issues/act.tsx";
import { Cause, Customers, type Of, Place, Releases } from "../issues/blocks.tsx";
import css from "../issues/issues.module.css";
import { PriorityHead, PriorityMark, RANK } from "../issues/priority.tsx";
import { columnsIn, LETTER, squeezed, widthsIn, type Column } from "../issues/room.ts";
import { FIRST, planOf } from "../issues/plan.ts";
import { Nothing } from "../shell/nothing.tsx";
import { Answer, Avatar, Bar, Block, ButtonLink, Chart, ChartGroup, type Columns, columnsOf, Field, Hidden, Hole, Measure, MiniBars, Named, Note, Read, Segmented, Split, Table, Tag, Unmatched, usePlan } from "../kit/index.ts";
import { readKept, writeKept } from "../shell/keep.ts";
import { KeptSearches } from "../shell/kept.tsx";
import { useTyped } from "../shell/typed.ts";

const search = z.object({
  view: z.enum(["open", "expected", "fixed"]).optional().catch(undefined),
  q: z.string().optional().catch(undefined),
  /** The issue in the rail. */
  at: z.string().optional().catch(undefined),
  /** The filter of V1, still in links people kept. */
  f: z.string().optional().catch(undefined),
});
const FROM_V1: Record<string, "expected" | "fixed"> = { resolved: "fixed", archived: "expected", muted: "expected" };
export const Route = createFileRoute("/_app/issues/")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, component: IssuesPage });

/** The path tells routes apart, and it fits: the method is on the issue. */
const pathOf = (where: string) => where.replace(/^[A-Z]+ (?=\/)/, "");
/** `twin`: another row has the same title in the same place. Only their services tell them apart. */
type Row = IssueRow & { twin: boolean };
function withTwins(rows: readonly IssueRow[]): Row[] {
  const seen = Map.groupBy(rows, ({ title, where }) => `${title}\n${where}`);
  return rows.map((one) => ({ ...one, twin: new Set(seen.get(`${one.title}\n${one.where}`)!.map(({ service }) => service)).size > 1 }));
}
const row = columnsOf<Row>();
const COLUMNS: Columns<Row> = [
  row.accessor("title", { id: "title", header: "Issue", cell: ({ row: { original } }) => <Named kind={original.kind} bad={original.state !== null}><span className={css.title}><span title={original.title}><Read as="error">{original.title}</Read></span>{original.twin && <small><Read>{original.service}</Read></small>}</span>{original.state && <Hidden>{`, ${original.state}`}</Hidden>}</Named>, meta: { phone: "minmax(0, 1fr)", waits: "name" } }),
  row.accessor(({ where }) => pathOf(where), { id: "where", header: "Where", meta: { phone: false, waits: "name" } }),
  row.accessor((one) => one.trend.join(), { id: "trend", header: "Trend", enableSorting: false, cell: ({ row: { original } }) => <span className={css.trend}><MiniBars values={squeezed(original.trend)} bad={original.state !== null} /></span>, meta: { phone: false, waits: "bar" } }),
  row.accessor((one) => (one.priority ? RANK[one.priority] : 0), { id: "priority", header: ({ column }) => <PriorityHead sorted={column.getIsSorted() !== false} />, sortDescFirst: true, cell: ({ row: { original } }) => original.priority && <PriorityMark priority={original.priority} />, meta: { phone: false } }),
  row.accessor("n", { id: "n", header: "Errors", cell: (cell) => count(cell.getValue()), meta: { align: "end" } }),
  row.accessor("customers", { id: "customers", header: "Customers", cell: (cell) => count(cell.getValue()), meta: { align: "end", phone: false } }),
  row.accessor((one) => one.assignee ?? "", { id: "who", header: "", cell: ({ row: { original } }) => original.assignee && <Avatar name={original.assignee} />, meta: { align: "end", phone: false } }),
];
/** While nobody has one, and nobody gave one a priority, there is no column for it. */
const columnsFor = (rows: readonly Row[]) => COLUMNS.filter(({ id }) => (id === "who" ? rows.some(({ assignee }) => assignee) : id !== "priority" || rows.some(({ priority }) => priority)));
/** What stands beside a title in its cell: the edge, the icon, the space after it. */
const ICON = 56;
/** The two sides of a cell, and what a long name takes to be ready to be cut. */
const SIDES = 31;
/** What is kept of this list under a name. */
const KEPT = ["q", "view"] as const;
/** The columns of a list nobody has seen yet. */
const BEFORE: Partial<Record<Column, number>> = { title: 320, where: 180, trend: 58, n: 62, customers: 96 };
const NONE = { open: "No open issue", expected: "Nothing is called expected", fixed: "Nothing fixed yet" } as const;

function IssuesPage() {
  const { at: { f = "", view = FROM_V1[f] ?? "open", q = "", at }, step, set } = useAddress(Route);
  const openPage = useOpen();
  const [text, setText] = useTyped(q, "at");
  const wanted = useDeferredValue(text);
  const [open, setOpen] = useState(false);
  const asked = useScoped(issueListFn, { view, ...(wanted && { q: wanted }) });
  const { data } = asked;
  const rows = useMemo(() => data && withTwins(data.rows), [data]);
  const list = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState<{ wide: number; place: Element | null }>({ wide: Infinity, place: null });
  useEffect(() => {
    // The list itself has no box of its own.
    const side = list.current?.parentElement;
    const watched = new ResizeObserver(() => side && setRoom({ wide: side.clientWidth, place: side }));
    if (side) watched.observe(side);
    return () => watched.disconnect();
  }, []);
  const widths = useMemo(() => {
    if (!room.place || !rows) return undefined;
    const signs = (of: (row: Row) => number) => rows.reduce((most, one) => Math.max(most, count(of(one)).length), 0);
    const titles = widthsIn(room.place, rows.map(({ title, twin, service }) => (twin ? `${title}  ${service}` : title))).map((width) => width + ICON);
    return columnsIn(columnsFor(rows).map(({ id }) => id as Column), room.wide, { titles, places: rows.map(({ where }) => Math.ceil(pathOf(where).length * LETTER) + SIDES), errors: signs(({ n }) => n), customers: signs(({ customers }) => customers) });
  }, [rows, room]);
  // The next wait has the columns of this list.
  const drawn = usePlan("issues", widths, BEFORE);
  const columns = useMemo(() => COLUMNS.flatMap((column) => {
    const width = drawn[column.id as Column];
    return width === undefined ? [] : [{ ...column, meta: { ...column.meta, width: column.id === "title" ? `minmax(${width}px, 1.4fr)` : column.id === "where" ? `minmax(${width}px, 1fr)` : `${width}px` } }];
  }), [drawn]);
  const here = rows?.find(({ fp }) => fp === at)?.fp ?? rows?.[0]?.fp;
  const enter = () => here && openPage({ is: "issue", id: here });
  const counted = (key: "open" | "expected" | "fixed", label: string) => ({ value: key, label, ...(data && { count: data.counts[key] }) });
  return (
    <div className={css.page}><Split label="This issue" open={open && here !== undefined} onClose={() => setOpen(false)} rail={here || (!rows && !asked.error) ? <Rail fp={here} /> : null}>
      <Bar end={<><Segmented label="Which issues" value={view} onChange={(next) => step({ view: next === "open" ? undefined : next, f: undefined, at: undefined })} options={[counted("open", "Open"), counted("expected", "Expected"), counted("fixed", "Fixed")]} /><KeptSearches scope="issues" kind="issue" now={writeKept({ q, view: view === "open" ? undefined : view })} read={(filter) => writeKept(readKept(filter, KEPT))} onPick={(saved) => { const { q: words, view: which } = readKept(saved, KEPT); step({ q: words, view: which as z.infer<typeof search>["view"], f: undefined, at: undefined }); }} /></>}>
        <Field label="Find an issue" hideLabel icon="search" type="search" placeholder="Find an issue" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
      </Bar>
      <div ref={list} className={css.list} onDoubleClick={enter} onKeyDown={(event) => { if (event.key === "Enter" && event.target instanceof HTMLElement && event.target.role === "grid") enter(); }}><Table
          key={view}
          of={asked}
          label="Issues"
          columns={columns}
          rows={rows}
          rowId={(one) => one.fp}
          selected={here}
          onSelect={(fp) => { set({ at: fp }); setOpen(true); }}
          isBad={(one) => one.state !== null}
          empty={wanted ? <Unmatched text={wanted} onClear={() => setText("")} /> : <Nothing one="issue" part="event" kind="issue" calm={NONE[view]} />}
        />{data && data.counts[view] > data.rows.length && <Note>{`The latest ${count(data.rows.length)} of ${count(data.counts[view])}`}</Note>}</div>
    </Split></div>
  );
}

/** One issue beside the list. Without it, the same blocks wait. */
function Rail({ fp }: { fp: string | undefined }) {
  const asked = useScoped(issuePageFn, { fp: fp ?? "" }, { enabled: fp !== undefined });
  return <Answer of={asked} waiting={<Short />}>{(issue) => <Short issue={issue} />}</Answer>;
}

function Short({ issue }: { issue?: IssuePage }) {
  const acts = useIssueActs(issue);
  const { from, to, live } = useScope();
  const zoom = useZoom();
  const plan = usePlan("issue rail", issue && planOf(issue, { tag: issue.state !== null, figures: [] }), FIRST);
  const of: Of = issue ? { issue } : { plan };
  const hot = Boolean(issue?.state);
  const page = issue && toOf({ is: "issue", id: issue.fp });
  const [n, what] = issue?.customersHit ? [issue.customersHit, "customer"] : [issue?.errors ?? 0, "error"];
  const drawn = { title: "Errors", quiet: true, kind: "bars", height: 132 } as const;
  return (
    <>
      <Block
        kind={issue?.kind ?? "issue"}
        tone={hot ? "bad" : undefined}
        title={issue?.title ?? <Hole w={190} />}
        tag={issue ? issue.state && <Tag>{issue.state}</Tag> : plan.tag && <Hole w={48} as="tag" />}
        link={page && <Go {...page} />}
        actions={issue && page && <><MoreActs issue={issue} acts={acts} kind="quiet" /><ButtonLink kind="quiet" render={<Go {...page} />}>Open</ButtonLink></>}
        footer={issue ? <><NextStep issue={issue} acts={acts} /><HandOver issue={issue} acts={acts} /></> : <><Hole w={78} as="control" /><Hole w={146} as="control" /></>}
      >
        <Measure {...(issue && { value: count(n), label: wordOf(n, what), aside: what === "customer" ? times(issue.errors, "error") : undefined })} />
        <ChartGroup period={[from, to]} now={live ? to : undefined} onZoom={zoom}>
          {issue ? <Chart {...drawn} start={issue.start} step={issue.step} series={[{ id: "errors", label: "Errors", tone: hot ? "bad" : 1, values: issue.series.errors }]} /> : <Chart waiting {...drawn} series={[{ id: "errors", label: "Errors", tone: 1 }]} />}
        </ChartGroup>
      </Block>
      <Cause {...of} />
      <Place {...of} short />
      <Releases {...of} />
      <Customers {...of} />
    </>
  );
}
/** After a figure that stands apart: "customers". */
const wordOf = (n: number, what: string) => times(n, what).replace(/^\S+ /, "");
