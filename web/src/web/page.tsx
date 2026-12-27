import { shortRelease } from "../../../server/lib/short-release.ts";
import type { OnePage, PageFault, PageRow } from "@server/api/pages.ts";
import { count, length, moved, share, times } from "@web/lib/say.ts";
import { toOf, type Subject } from "@web/lib/subject.ts";
import { Block, ButtonLink, Hole, Ident, Line, Lines, Measure, Read, StepArea, Tag, Timeline, usePlan, type Kind, type TimelineStep } from "../kit/index.ts";
import { Go } from "../shell/go.tsx";

/** How much, what failed, how long: the order of every page about one thing. */
export const ABOUT = ["views", "errors", "press", "paint", "shift"] as const;
export type About = (typeof ABOUT)[number];
export const NAMES: Record<About, string> = { press: "Click response", paint: "Largest paint", shift: "Layout shift", views: "Views", errors: "Errors" };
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
export const FAULTS: Record<PageFault, string> = { errors: "Errors", press: "Slow clicks", paint: "Slow paint", shift: "Moves" };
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

/** What a load is made of, from the moment someone asked, and the two moments that people see. */
export function stepsOf({ load, server }: Pick<OnePage, "load" | "server">): TimelineStep[] {
  if (!load) return [];
  const { ttfb, html, scriptsStart, scriptsEnd, file, fileStart, fileEnd, hydrationStart, hydration, firstPaint, largest } = load;
  const from = (id: string, name: TimelineStep["name"], as: TimelineStep["as"], start: number, end: number, took = end - start): TimelineStep => ({ id, name: typeof name === "string" ? <Read as="text">{name}</Read> : name, as, start, took: end - start, figure: length(took) });
  const seen = (id: string, name: string, at: number): TimelineStep => ({ id, name: <Read as="text">{name}</Read>, start: at, took: 0, figure: length(at) });
  const steps: (TimelineStep | false)[] = [
    ttfb !== null && from("server", "Server", "database", 0, ttfb),
    ttfb !== null && server !== null && server.data !== null && server.data >= 1 && from("data", server.loader ? <Read>{server.loader}</Read> : "Data", "database", Math.max(0, ttfb - (server.render ?? 0) - server.data), Math.max(0, ttfb - (server.render ?? 0)), server.data),
    ttfb !== null && server !== null && server.render !== null && server.render >= 1 && from("render", "Render", "database", Math.max(0, ttfb - server.render), ttfb, server.render),
    html !== null && ttfb !== null && from("html", "HTML", "queue", ttfb, html),
    scriptsStart !== null && scriptsEnd !== null && from("scripts", "Scripts", "code", scriptsStart, scriptsEnd),
    file !== "" && fileStart !== null && fileEnd !== null && from("file", <Read>{file.split("/").at(-1)!}</Read>, "provider", fileStart, fileEnd),
    hydration !== null && hydrationStart !== null && from("hydration", "Hydration", "code", hydrationStart, hydrationStart + hydration),
    firstPaint !== null && seen("first", "First paint", firstPaint),
    seen("largest", "Largest paint", largest),
  ];
  return steps.filter((step) => step !== false);
}
export function Load({ page }: { page: OnePage | undefined }) {
  const steps = page && stepsOf(page);
  const whole = Math.max(1, ...(steps ?? []).map(({ start, took }) => start + took));
  return (
    <Block kind="traces" title="Load" actions={page ? page.trace && <ButtonLink kind="quiet" render={<Go {...toOf({ is: "trace", id: page.trace })} />}>Open trace</ButtonLink> : <Hole w={84} as="control" />}>
      {steps ? <Timeline label="One load" steps={steps} whole={whole} format={length} /> : <Timeline waiting label="One load" />}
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
const WHY: Record<string, string> = { NOTHING_HAPPENED: "Nothing happened", STILL_WAITING: "Pressed again" };
const upper = (word: string) => word[0]!.toUpperCase() + word.slice(1);
/** All that stands beside a page while one of its figures is shown. */
export function partsOf(page: OnePage, about: About): Part[] {
  const { scripts, issues, otherIssues, visitors, ignored, fault } = page;
  const seen = visitors.reduce((sum, { n }) => sum + n, 0) || 1;
  const figure = (one: OnePage["visitors"][number]) => (about === "views" ? count(one.n) : about === "errors" ? failedOf(one.failed / one.n) : saidOf(about, one[about]));
  const parts: (Part | false)[] = [
    about !== "errors" && behind(page, about),
    about === "press" && { kind: "file", title: "Scripts", rows: scripts.map(({ name, since, value }) => ({ id: name, name: name.split(" ")[0]!.split("/").at(-1)!, code: true, share: since ?? undefined, figure: saidOf("press", value) })) },
    { kind: "issue", title: "Issues", bad: fault === "errors", rows: [
      // It broke no view that was not broken already.
      ...issues.map(({ fp, title, n }) => ({ id: fp, name: title, ...(n ? { figure: count(n) } : { share: "After another" }), to: { is: "issue" as const, id: fp } })),
      ...(otherIssues ? [{ id: "rest", name: times(otherIssues.count, "other"), figure: count(otherIssues.n) }] : []),
    ] },
    (about === "press" || about === "errors") && { kind: "module", title: "Ignored clicks", rows: ignored.map(({ name, reason, n }) => ({ id: `${name} ${reason}`, name: pressedName(name), share: WHY[reason] ?? reason, figure: count(n) })) },
    { kind: "person", title: "Visitors", rows: visitors.map((one) => ({ id: one.name, name: upper(one.name), share: share(one.n / seen, "short"), figure: figure(one) })) },
  ];
  return parts.filter((part): part is Part => part !== false && part.rows.length > 0);
}
/** What is kept of them for the next wait. */
export type PartToCome = { kind: Kind; title: string; bad?: boolean; waits: number };
export const toCome = (parts: readonly Part[]): PartToCome[] => parts.map(({ kind, title, bad, rows }) => ({ kind, title, bad, waits: rows.length }));
export const PartBlocks = ({ parts }: { parts: readonly (Part | PartToCome)[] }) => parts.map((part) => (
  <Block key={part.title} kind={part.kind} tone={part.bad ? "bad" : undefined} title={part.title}>
    {"waits" in part ? <Lines label={part.title} waiting={part.waits} /> : (
      <Lines label={part.title}>{part.rows.map(({ id, name, code, share: of, figure, to }, i) => {
        const said = { name: code ? <Ident>{name}</Ident> : <span title={name}><Read as={part.kind === "issue" ? "error" : "text"}>{name}</Read></span>, state: of, figure: figure || undefined, bad: (part.bad && i === 0) || undefined };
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
  const plan = usePlan<Plan>("page beside", page && parts && { parts: toCome(parts), load: page.load !== null }, { parts: [{ kind: "module", title: "Clicks", waits: 2 }], load: true });
  const link = row && toOf({ is: "page", service: row.service, page: row.page });
  return (
    <>
      <Block kind="browser" tone={row?.fault ? "bad" : undefined} title={row ? <Ident>{row.page}</Ident> : <Hole w={128} />} tag={row?.fault && <Tag>{FAULTS[row.fault]}</Tag>} link={link && <Go {...link} />} actions={link ? <ButtonLink kind="quiet" render={<Go {...link} />}>Open</ButtonLink> : <Hole w={44} as="control" />}><Worst row={row} page={page} /></Block>
      <PartBlocks parts={parts ?? plan.parts} />
      {plan.load && <Load page={page} />}
    </>
  );
}
