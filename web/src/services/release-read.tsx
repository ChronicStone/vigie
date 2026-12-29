import type { ReleasePage } from "@server/api/releases.ts";
import type { ReactNode } from "react";
import { releasePageFn } from "@web/fns/releases.ts";
import { errorStatus, useFn } from "@web/lib/api.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { ago, clock, count, length, rate, share, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Address, deedsOf, filterOf, type Subject, toOf } from "@web/lib/subject.ts";
import { Amount, Answer, Block, ButtonLink, Chart, ChartGroup, columnsOf, DeedMenu, Empty, Figures, Hole, Ident, MenuItem, Name, Named, ObjectHeader, Pairs, Sheet, Sides, Table, Tag, TwoLines, usePlan, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { shortRelease } from "../../../server/lib/short-release.ts";
import { useSlim } from "../kit/media.ts";
import { PageName } from "../shell/bar.tsx";
import { toCome } from "./plan.ts";
import { providerOf } from "./provider.tsx";
import { Broken, brokenPlan, figureOf, named, releaseOf, subjectOf, VerdictTag, wentOut, type BrokenPlan } from "./release.tsx";
import { askerOf } from "./said.ts";

/** What stands on the page of a release, for the next time it waits. */
type Plan = { figures: FigureToCome[]; tag: number; isTitled: boolean; compares: boolean; broken: BrokenPlan[]; changed: number; facts: string[]; failed: boolean; machines: boolean };
const FIRST: Plan = { figures: [{ id: "p95", label: "p95", note: true }, { id: "calls", label: "Requests", note: true }, { id: "failed", label: "Failed", note: true }], tag: 96, isTitled: true, compares: true, broken: [], changed: 0, facts: ["At", "By", "Commit", "Before it"], failed: false, machines: true };
const HOUR = 3_600_000;

/** One release: the hour since it went out against the hour before, what it made worse, the issues that came with it and who made it. Under them the proof of each thing it broke. */
export function ReleaseRead({ version, isChosen }: { /** Left out while the list is on its way. */ version: string | undefined; /** Somebody asked for it: its name is in the bar. */ isChosen: boolean }) {
  const { env } = useScope();
  const slim = useSlim();
  const asked = useFn(releasePageFn, { env, version: version ?? "" }, { enabled: version !== undefined });
  const plan = usePlan("release", asked.data && planOf(asked.data), FIRST);
  const file = (page?: ReleasePage) => {
    const isBad = page !== undefined && page.brokeInAll > 0 && page.now;
    const [broke, changed] = [page?.broke, page && changedOf(page)];
    const hasMoved = plan.broken.length > 0;
    return (
      <>
        <ObjectHeader kind="release" as="text" tone={isBad ? "bad" : undefined} name={page && shortRelease(page.version)} whole={page?.version} mono tag={page ? <>{page.now && <Tag tone="good">Live</Tag>}<VerdictTag of={{ ...page, broke: page.brokeInAll }} /></> : <Hole w={plan.tag} as="tag" />} menu={page ? <More page={page} /> : "waits"}
          actions={page ? <>{page.previous !== null && <ButtonLink render={<Go {...compared(page, page.previous)} />}>Compare</ButtonLink>}{!isChosen && <ButtonLink render={<Go {...toOf(releaseOf(page.version))} />}>Open</ButtonLink>}</> : plan.compares && <Hole w={isChosen ? 78 : 140} as="control" />}
          facts={<><Figures label="This release" {...(page ? { figures: figuresOf(page) } : { waiting: true, figures: plan.figures })} /><Since page={page}/></>}>{page ? page.title : plan.isTitled && <Hole w={180} />}</ObjectHeader>
        <Sheet>
          {hasMoved ? <Moves title={broke?.some((one) => one.failing || one.queries) ?? true ? "Broke" : "Slower"} bad={isBad} rows={broke?.map(brokenMove)} many={plan.broken.length} /> : plan.changed > 0 && <Moves title="Changed" rows={changed?.slice(0, 3)} many={Math.min(3, plan.changed)} />}
          <Block span={6} kind="issue" title="New issues" meta={page && count(page.news.length)}><News news={page?.news} /></Block>
          <Block span={6} kind="clock" title="Went out">{page ? <Pairs rows={wentOut(page)} /> : <Pairs waiting={plan.facts} />}</Block>
          {plan.broken.map((each, nth) => <Broken key={nth} nth={nth} one={broke?.[nth]} plan={each} page={page} />)}
          {plan.failed && <Block kind="chart" title="Failed requests"><Failed page={page} /></Block>}
          {hasMoved ? plan.changed > 0 && <Moves title="Changed too" rows={changed} many={plan.changed} /> : plan.changed > 3 && <Moves title="Changed too" rows={changed?.slice(3)} many={plan.changed - 3} />}
          {plan.machines && <Block span={6} kind="worker" title="Machines" meta={page && count(page.machines.length)}><Table label="Machines" fit columns={MACHINES} rows={page?.machines} rowId={({ name }) => name} empty="" /></Block>}
          <Block span={6} kind="release" title="Details"><Pairs {...(page ? { rows: eachOf(page) } : { waiting: ["Runs in", "Queries a request", "Customers with an error"] })} /></Block>
        </Sheet>
      </>
    );
  };
  // On a phone the list is not beside it.
  if (slim && asked.error && errorStatus(asked.error) === 404) return <Empty action={<ButtonLink render={<Go to="/services/releases" />}>All releases</ButtonLink>}>This release does not exist</Empty>;
  return <Answer of={asked} waiting={file()}>{(page) => <>{isChosen && <PageName>{shortRelease(page.version)}</PageName>}{file(page)}</>}</Answer>;
}

/** Its requests beside those of the release before it, over the two windows the page is about. */
const compared = ({ version, from, to }: ReleasePage, previous: string): Address => ({ to: "/logs/compare", search: { kind: "request", q: filterOf(releaseOf(version)), vs: filterOf(releaseOf(previous)), from, to: Math.max(to, from + HOUR) } });
/** What else can be done with it. Compare has its own button. */
function More({ page: { version, url, source } }: { page: ReleasePage }) {
  const to = Object.fromEntries(deedsOf(releaseOf(version)).filter(({ deed }) => deed !== "open" && deed !== "compare").map(({ deed, address }) => [deed, address]));
  return <DeedMenu to={to} kind="secondary">{url && <MenuItem icon="open" onSelect={() => window.open(url, "_blank", "noopener")}>{source ? `Open ${source}` : "Open build"}</MenuItem>}</DeedMenu>;
}

const failedOf = (side: ReleasePage["before"]) => (side ? side.failed / side.calls : 0);
/** Held against as long before it: another release that came in between makes one side shorter, and then it is a pace. */
function figuresOf({ before, after, from, at, to, broke, now }: ReleasePage): Figure[] {
  const isEven = Math.abs(at - from - (to - at)) < 60_000;
  const calls = (side: ReleasePage["before"], ms: number) => (side ? (isEven ? count(side.calls) : rate(side.calls / Math.max(1, ms / 60_000))) : "0");
  const was = (said: string) => (before && after ? `was ${said}` : undefined);
  return [
    { id: "p95", label: "p95", value: after ? length(after.p95) : "–", note: was(length(before?.p95 ?? 0)) },
    { id: "calls", label: isEven ? "Requests" : "Requests a minute", value: calls(after, to - at), note: was(calls(before, at - from)) },
    { id: "failed", label: "Failed", value: after ? share(failedOf(after)) : "–", note: was(share(failedOf(before))), tone: now && broke.some(({ failing }) => failing) ? "bad" : undefined },
  ];
}
const eachOf = ({ before, after, customers, services }: ReleasePage) => [
  ["Runs in", named(services)] as const,
  ["Queries a request", after ? `${rate(after.queries)}${before ? `, was ${rate(before.queries)}` : ""}` : "–"] as const,
  customers !== null && (["Customers with an error", count(customers)] as const),
];

function planOf(page: ReleasePage): Plan {
  const { broke, brokeInAll, unsure, machines, series } = page;
  return {
    figures: toCome(figuresOf(page)), tag: brokeInAll ? 60 : unsure ? 96 : 104, isTitled: page.title !== "", compares: page.previous !== null, broken: broke.map(brokenPlan), changed: changedOf(page).length,
    facts: wentOut(page).map(([name]) => name), failed: !broke.some(({ failing }) => failing) && series.failed.some((n) => n > 0), machines: machines.length > 0,
  };
}

const BEFORE = { name: "Hour before" };
/** The time of a request, two minutes by two: the hour since it went out over the hour before. */
function Since({ page }: { page: ReleasePage | undefined }) {
  const drawn = { title: "Time of a request", kind: "steps", height: 330 } as const;
  if (!page) return <ChartGroup period={[0, HOUR]}><Chart waiting {...drawn} before={BEFORE} series={[{ id: "since", label: "Hour since", tone: 1 }]} /></ChartGroup>;
  const { series: { p95 }, start, step, after } = page;
  const half = Math.round(HOUR / step);
  const from = start + half * step;
  return <ChartGroup period={[from, from + HOUR]}><Chart {...drawn} start={from} step={step} format={length} before={{ ...BEFORE, values: p95.slice(0, half) }} series={[{ id: "since", label: "Hour since", tone: 1, values: p95.slice(half), whole: after?.p95, fill: true }]} /></ChartGroup>;
}
function Failed({ page }: { page: ReleasePage | undefined }) {
  const drawn = { title: "Share of the requests that failed", kind: "steps", height: 160, names: "all" } as const;
  if (!page) return <ChartGroup period={[0, HOUR]}><Chart waiting {...drawn} /></ChartGroup>;
  const { series: { failed }, start, step, at } = page;
  return <ChartGroup period={[start, start + failed.length * step]} events={[{ at, label: "Out" }]}><Chart {...drawn} start={start} step={step} format={share} series={[{ id: "failed", label: "Failed", tone: 1, values: failed, fill: true }]} /></ChartGroup>;
}

/** One thing that moved with it: what it was and what it is, as amounts to draw and in words. */
type Move = { id: string; of: Subject; name: ReactNode; sides: readonly [before: number, since: number]; was: string; is: string; label?: string; bad?: boolean };
function brokenMove(one: ReleasePage["broke"][number]): Move {
  const { value, label, was, sides } = figureOf(one);
  const of = subjectOf(one);
  return { id: `${one.kind} ${one.method} ${one.name}`, of, name: one.kind === "provider" ? <Named kind="provider">{one.label}</Named> : <Name of={of} plain inline />, sides, was, is: value, label: label === "p95" ? undefined : label.split(" ")[0], bad: one.failing || one.queries };
}
/** What else moved: who is called no more or half as much, who is called for the first time, and what takes longer or less. */
function changedOf({ others: { fewer, born, changed } }: ReleasePage): Move[] {
  const pace = (n: number) => (n ? `${rate(n)}/min` : "None");
  const all = [...changed.map((one) => ({ ...one, was: length(one.before), is: length(one.after) })), ...fewer.map((one) => ({ ...one, was: pace(one.before), is: pace(one.after) })), ...born.map((one) => ({ ...one, before: 0, was: "None", is: pace(one.after) }))];
  return all.map(({ kind, name, host, method, before, after, was, is }) => {
    const of: Subject = kind === "provider" ? providerOf(host) : kind === "job" ? { is: "job", name: host } : { is: "route", method, route: host };
    return { id: `${kind} ${method} ${host}`, of, name: kind === "provider" ? <Named kind="provider">{name}</Named> : <Name of={of} plain inline />, sides: [before, after], was, is };
  });
}
const move = columnsOf<Move>();
const MOVES: Columns<Move> = [
  move.accessor("name", { header: "Name", enableSorting: false, cell: (cell) => cell.getValue(), meta: { width: "minmax(180px, 1fr)", phone: "minmax(120px, 1fr)", waits: "call" } }),
  move.accessor("id", { id: "sides", header: "Before, since", enableSorting: false, cell: ({ row: { original: { sides: [before, after], bad } } }) => <Sides before={before} after={after} of={Math.max(before, after)} bad={bad} />, meta: { width: "minmax(96px, min(184px, 18%))", phone: false, waits: "bar" } }),
  move.accessor("was", { header: "Was", enableSorting: false, cell: (cell) => cell.getValue() && `was ${cell.getValue()}`, meta: { width: "116px", align: "end", quiet: true, phone: false } }),
  move.accessor("is", { header: "Is", enableSorting: false, cell: ({ row: { original: { is, label } } }) => <><strong><Amount>{is}</Amount></strong>{label && ` ${label}`}</>, meta: { width: "152px", phone: "under", align: "end" } }),
];
function Moves({ title, rows, many, bad }: { title: string; rows: Move[] | undefined; /** How many are to come. */ many: number; bad?: boolean }) {
  const open = useOpen();
  return <Block kind="service" tone={bad ? "bad" : undefined} title={title} meta={count(rows?.length ?? many)}><Table label={title} fit bare tall columns={MOVES} rows={rows} rowId={({ id }) => id} onOpen={(id) => { const found = rows?.find((one) => one.id === id); if (found) open(found.of); }} empty="" /></Block>;
}

type Issue = ReleasePage["news"][number];
const issueOf = ({ fp, title }: Pick<Issue, "fp" | "title">) => ({ is: "issue", id: fp, name: title }) satisfies Subject;
const issue = columnsOf<Issue>();
const ISSUES: Columns<Issue> = [issue.accessor("title", { header: "Issue", enableSorting: false, meta: { width: "minmax(0, 1fr)", waits: "pair" }, cell: ({ row: { original: one } }) => (
  <TwoLines name={<Name of={issueOf(one)} plain bare />} figure={one.back ? "Came back" : times(one.n, "event")} aside={one.first > 0 && ago(one.first)}
    under={one.job || one.work.includes(" ") ? <Name of={askerOf({ entry: one.work, job: one.job })} plain bare inline /> : <Ident>{one.work}</Ident>} />
) })];
function News({ news }: { news: Issue[] | undefined }) {
  const open = useOpen();
  return <Table label="New issues" fit bare pair columns={ISSUES} rows={news} rowId={({ fp }) => fp} onOpen={(fp) => open({ is: "issue", id: fp })} empty="No new issue" />;
}

type Machine = ReleasePage["machines"][number];
const machine = columnsOf<Machine>();
const MACHINES: Columns<Machine> = [
  machine.accessor("name", { header: "Machine", enableSorting: false, cell: ({ row: { original } }) => <Named kind={original.service.includes("worker") ? "worker" : "service"}>{original.name}</Named>, meta: { width: "minmax(120px, 1fr)" } }),
  // They go one after the other, seconds apart.
  machine.accessor("first", { header: "First heard", enableSorting: false, cell: (cell) => clock(cell.getValue(), "second"), meta: { width: "96px", align: "end" } }),
];
