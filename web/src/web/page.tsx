import { shortRelease } from "../../../server/lib/short-release.ts";
import type { OnePage, PageFault, PageRow } from "@server/api/pages.ts";
import { clock, count, length, moved, share, times } from "@web/lib/say.ts";
import { toOf, type Subject } from "@web/lib/subject.ts";
import { type ComponentProps, useMemo } from "react";
import { Amount, Block, ButtonLink, columnsOf, type Columns, Compared, Hole, Ident, Line, Lines, Measure, Read, StepArea, Table, Tag, TimeLanes, usePlan, type Kind } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";
import type { About } from "./search.ts";

export const NAMES: Record<About, string> = { press: "Click response", paint: "Largest paint", shift: "Layout shift", views: "Views", errors: "Met an error" };
type Vital = "press" | "paint" | "shift";
export const isVital = (about: About): about is Vital => about === "press" || about === "paint" || about === "shift";

/** What a rail has room for. */
const LONGEST = 28;
/** `button "Add to basket"` is Add to basket: that it is a button is no news in a list of buttons. */
const pressedName = (name: string) => /^\w+ "(.+)"$/.exec(name)?.[1] ?? (name.includes(" > ") ? elementName(name) : name.replace(/^link to /, ""));
/** The end of `main > section#photo > img` is the thing itself. */
function elementName(name: string) {
  const parts = name.replace(/ \/\S+$/, "").split(" > ").slice(-2);
  return parts.join(" > ").length > LONGEST ? parts.at(-1)! : parts.join(" > ");
}

/** One of the three figures of a page, as it is said: a time, or how much of it moved. */
export const saidOf = (about: Vital, value: number | null) => (value === null ? "" : about === "shift" ? moved(value) : length(value));
export const failedOf = (part: number) => (part ? share(part) : "0");

type Known = Pick<PageRow, "fault" | "since" | "now" | "failed" | "press" | "paint" | "shift" | "views">;
const FAULTS: Record<PageFault, string> = { errors: "Errors", press: "Slow clicks", paint: "Slow paint", shift: "Moves" };
/** The release that is judged: "since 2.4", or "in 2.4" when it was so before. Nothing when the whole period is. */
const releaseOf = ({ since, now }: Pick<Known, "since" | "now">) => (since ? `since ${shortRelease(since.version)}` : now ? `in ${shortRelease(now.version)}` : "");
/** What is wrong, and in which release: the figures beside it are of the whole period. */
export const verdictOf = (page: Pick<Known, "fault" | "since" | "now">) => (page.fault ? [FAULTS[page.fault], releaseOf(page)].filter(Boolean).join(" ") : "");
export const PageTag = ({ page }: { page: Pick<Known, "fault" | "since" | "now"> }) => page.fault && <Tag>{verdictOf(page)}</Tag>;
/** The figure of `fault` in one of them, as it is said. */
export const faultSaid = (fault: PageFault, of: Pick<Known, "failed" | "press" | "paint" | "shift">) => (fault === "errors" ? failedOf(of.failed) : saidOf(fault, of[fault]));
/** What matters most of it now: what is wrong, else how it answers, else how many see it. */
export const matters = ({ fault, press, paint }: Known): About => fault ?? (press !== null ? "press" : paint !== null ? "paint" : "views");

/** The figure that matters for this page now. The list knows it already: only its curve waits. */
function Worst({ row, page }: { row: PageRow | undefined; page: OnePage | undefined }) {
  const known = page ?? row;
  if (!known) return <><Measure /><StepArea waiting height={56} /></>;
  const about = matters(known);
  const { now } = known;
  const said = about === "views" ? count(known.views) : faultSaid(about, known);
  return <><Measure value={said} label={NAMES[about]} aside={now && about !== "views" ? `${faultSaid(about, now)} ${releaseOf(known)}` : undefined} />{page ? <StepArea values={valuesOf(page, about)} height={56} /> : <StepArea waiting height={56} />}</>;
}
/** The last moment is not whole yet: what is counted would fall there. */
const valuesOf = ({ series }: OnePage, about: About) => (about === "errors" ? series.failed.slice(0, -1) : about === "views" ? series.views.slice(0, -1) : series[about]);

type Lane = NonNullable<Extract<ComponentProps<typeof TimeLanes>, { of: unknown }>["of"]>["lanes"][number];
/** What a load is made of, from the moment someone asked, the longest first. */
export function lanesOf({ load, server }: Pick<OnePage, "load" | "server">): Lane[] {
  if (!load) return [];
  const { ttfb, html, scriptsStart, scriptsEnd, file, fileStart, fileEnd, hydrationStart, hydration } = load;
  const from = (id: string, name: string, kind: Lane["kind"], at: number, end: number, spent = end - at) => ({ id, name, kind, at, took: end - at, spent });
  const all = [
    ttfb !== null && from("server", "Server", "page", 0, ttfb),
    ttfb !== null && server !== null && server.data !== null && server.data >= 1 && from("data", server.loader || "Data", "database", Math.max(0, ttfb - (server.render ?? 0) - server.data), Math.max(0, ttfb - (server.render ?? 0)), server.data),
    ttfb !== null && server !== null && server.render !== null && server.render >= 1 && from("render", "Render", "code", Math.max(0, ttfb - server.render), ttfb, server.render),
    html !== null && ttfb !== null && from("html", "HTML", "page", ttfb, html),
    scriptsStart !== null && scriptsEnd !== null && from("scripts", "Scripts", "code", scriptsStart, scriptsEnd),
    file !== "" && fileStart !== null && fileEnd !== null && from("file", file.split("/").at(-1)!, "provider", fileStart, fileEnd),
    hydration !== null && hydrationStart !== null && from("hydration", "Hydration", "code", hydrationStart, hydrationStart + hydration),
  ].filter((one) => one !== false).toSorted((a, b) => b.spent - a.spent);
  return all.map(({ id, name, kind, at, took, spent }, i) => ({ id, name, kind, times: 0, took: spent, bad: false, bars: [{ step: id, at, took, spent, name: "", times: 1, bad: false, longest: i === 0 }] }));
}
/** The one in the middle, so that it looks like most. */
export function Load({ page, over }: { page: OnePage | undefined; /** When it is not of the period: "30 days". */ over?: string }) {
  const trace = page?.trace && toOf({ is: "trace", id: page.trace });
  const lanes = page && lanesOf(page);
  return (
    <Block kind="traces" title="Loading" meta={over} actions={page ? trace && <ButtonLink render={<Go {...trace} />}>Open trace</ButtonLink> : <Hole w={84} as="control" />}>
      {page && lanes ? <TimeLanes label="One load" about={<><small>Typical</small>{page.loadedAt && clock(page.loadedAt, "second")}</>} of={{ lasted: Math.max(page.load?.largest ?? 0, ...lanes.flatMap(({ bars }) => bars.map(({ at, took }) => at + took))), lanes, more: 0 }} format={length} many={() => ""} open={() => trace || toOf({ is: "page", service: page.service, page: page.page })} /> : <TimeLanes waiting label="One load" />}
    </Block>
  );
}

/** A list beside a page: what the figure that is shown is made of. */
type Part = { kind: Kind; title: string; bad?: boolean; rows: { id: string; name: string; /** A name of the code. */ code?: boolean; share?: string; figure?: string; to?: Subject; bad?: boolean }[] };
type Named = OnePage["clicks"];
const rowsOf = (rows: Named, name: (name: string) => string, say: (value: number | null) => string, code = false): Part["rows"] => rows.map((row) => ({ id: row.name, name: name(row.name), code, share: share(row.share, "short"), figure: say(row.value) }));
/** The names behind a figure, those that weigh most first. */
function behind({ clicks, largest, moved, from, fault }: OnePage, about: About): Part {
  const said = { bad: fault === about };
  if (about === "paint") return { ...said, kind: "file", title: "Largest", rows: rowsOf(largest, elementName, (value) => saidOf("paint", value), true) };
  if (about === "shift") return { ...said, kind: "module", title: "Moved", rows: rowsOf(moved, elementName, (value) => saidOf("shift", value), true) };
  if (about === "views") return { ...said, kind: "browser", title: "From", rows: rowsOf(from, (name) => name, () => "", true) };
  return { ...said, kind: "module", title: fault === "press" ? "Slow clicks" : "Clicks", rows: rowsOf(clicks, pressedName, (value) => saidOf("press", value)) };
}
/** All that stands beside a page while one of its figures is shown, over those who saw it and under them. */
export function partsOf(page: OnePage, about: About): Part[] {
  const { scripts, issues, otherIssues, ignored, fault } = page;
  const parts: (Part | false)[] = [
    { kind: "issue", title: "Issues", bad: fault === "errors", rows: [
      // It broke no view that was not broken already.
      ...issues.map(({ fp, title, n }) => ({ id: fp, name: title, ...(n ? { figure: count(n) } : { share: "After another" }), to: { is: "issue" as const, id: fp } })),
      ...(otherIssues ? [{ id: "rest", name: times(otherIssues.count, "other"), figure: count(otherIssues.n) }] : []),
    ] },
    about !== "errors" && behind(page, about),
    about === "press" && { kind: "file", title: "Scripts", rows: scripts.map(({ name, since, value }) => ({ id: name, name: name.split(" ")[0]!.split("/").at(-1)!, code: true, share: since ?? undefined, figure: saidOf("press", value) })) },
    (about === "press" || about === "errors") && { kind: "module", title: "Clicks with no answer", rows: ignored.map(({ name, reason, n }) => ({ id: `${name} ${reason}`, name: pressedName(name), figure: count(n) })) },
  ];
  return parts.filter((part): part is Part => part !== false && part.rows.length > 0);
}

type Visitor = OnePage["visitors"][number] & { part: number };
const upper = (word: string) => word[0]!.toUpperCase() + word.slice(1);
const device = columnsOf<Visitor>();
/** What they saw it on, how many views, and the figure that is shown, for each. */
export function SeenOn({ page, about, waiting, over }: { page: OnePage | undefined; about: About; waiting: number; over?: string }) {
  const most = Math.max(1, ...(page?.visitors ?? []).map(({ n }) => n));
  const columns = useMemo((): Columns<Visitor> => [
    device.accessor("name", { header: "Device", enableSorting: false, cell: (cell) => upper(cell.getValue()), meta: { width: "minmax(80px, 1fr)" } }),
    device.accessor("n", { header: "Views", enableSorting: false, cell: ({ row: { original: { n, part } } }) => <Compared share={part}>{count(n)}</Compared>, meta: { width: "minmax(120px, 160px)", phone: "132px", align: "end", waits: "compared" } }),
    ...(about === "views" ? [] : [device.accessor((one) => (about === "errors" ? one.failed / one.n : (one[about] ?? 0)), { id: "about", header: NAMES[about], enableSorting: false, cell: ({ row: { original: one } }) => { const said = about === "errors" ? failedOf(one.failed / one.n) : saidOf(about, one[about]); return isBadIn(page, about, one) ? <Amount bad>{said}</Amount> : said; }, meta: { width: "120px", phone: "104px", align: "end" as const } })]),
  ], [about, page]);
  return (
    <Block kind="person" title="Seen on" meta={over} actions={page ? <ButtonLink render={<Go to="/web/visits" search={{ only: { page: page.page } }} />}>Visits</ButtonLink> : <Hole w={56} as="control" />}>
      <Table label="Seen on" fit first={waiting} columns={columns} rows={page?.visitors.map((one) => ({ ...one, part: one.n / most }))} rowId={({ name }) => name} empty="" />
    </Block>
  );
}
/** Where it goes wrong: over the limit, or most of what broke. */
const isBadIn = (page: OnePage | undefined, about: About, one: Visitor) => page?.fault === about && (about === "errors" ? one.failed / one.n > page.failed : isVital(about) && (one[about] ?? 0) > (page[about] ?? 0));

/** What is kept of them for the next wait. */
export type PartToCome = { kind: Kind; title: string; bad?: undefined; waits: number };
export const toCome = (parts: readonly Part[]): PartToCome[] => parts.map(({ kind, title, rows }) => ({ kind, title, waits: rows.length }));
export const PartBlocks = ({ parts, over }: { parts: readonly (Part | PartToCome)[]; over?: string }) => parts.map((part) => (
  <Block key={part.title} kind={part.kind} tone={part.bad ? "bad" : undefined} title={part.title} meta={over} actions={part.bad && !("waits" in part) && part.rows.length > 1 ? <span><Amount bad>{count(part.rows.length)}</Amount></span> : undefined}>
    {"waits" in part ? <Lines label={part.title} waiting={part.waits} /> : (
      <Lines label={part.title}>{part.rows.map(({ id, name, code, share: of, figure, to }, i) => {
        const said = { name: code ? <Ident>{name}</Ident> : <span title={name}><Read as={part.kind === "issue" ? "error" : "text"}>{name}</Read></span>, state: of, figure: figure ? (part.bad ? <Amount bad>{figure}</Amount> : figure) : undefined, bad: (part.bad && i === 0) || undefined };
        return to ? <Line key={id} {...said} to={to} /> : <Line key={id} {...said} />;
      })}</Lines>
    )}
  </Block>
));

type Plan = { parts: PartToCome[]; load: boolean };
/** One page beside the list of them. What the list says of it is there at once. */
export function PageShort({ row, page }: { row: PageRow | undefined; page: OnePage | undefined }) {
  // What is over them is in the red already.
  const parts = page && [behind(page, matters(page))].filter(({ rows }) => rows.length > 0).map((part) => ({ ...part, bad: false }));
  const plan = usePlan<Plan>("page beside", page && parts && { parts: toCome(parts), load: page.load !== null }, { parts: [{ kind: "module", title: "Clicks", waits: 5 }], load: true });
  const link = row && toOf({ is: "page", service: row.service, page: row.page });
  return (
    <>
      <Block kind="browser" tone={row?.fault ? "bad" : undefined} title={row ? <Ident>{row.page}</Ident> : <Hole w={128} />} tag={row?.fault && <Tag>{FAULTS[row.fault]}</Tag>} link={link && <Go {...link} />} actions={link ? <ButtonLink render={<Go {...link} />}>Open</ButtonLink> : <Hole w={44} as="control" />}><Worst row={row} page={page} /></Block>
      <PartBlocks parts={parts ?? plan.parts} />
      {plan.load && <Load page={page} />}
    </>
  );
}
