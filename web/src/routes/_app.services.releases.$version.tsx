import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import type { ReleasePage } from "@server/api/releases.ts";
import { releasePageFn } from "@web/fns/releases.ts";
import { useFn } from "@web/lib/api.ts";
import { useOpen } from "@web/lib/go.tsx";
import { ago, at as when, clock, count, length, rate, share } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import type { Subject } from "@web/lib/subject.ts";
import { Answer, Block, Chart, ChartGroup, columnsOf, Empty, Figures, Hole, Ident, Name, Named, ObjectHeader, Split, Table, ThingMenu, usePlan, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { toCome } from "../services/plan.ts";
import { providerOf } from "../services/provider.tsx";
import { BeforeSince, Broken, brokenPlan, factsOf, MadeBy, releaseOf, VerdictTag, type BrokenPlan, type Moved } from "../services/release.tsx";
import { askerOf, wholeOf } from "../services/statement.tsx";
import { PageName } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/services/releases/$version")({ staticData: { tools: ["live"] }, component: OneRelease });

/** What stands on the page of a release, for the next time it waits. */
type Plan = { figures: FigureToCome[]; tag: number; isTitled: boolean; broken: BrokenPlan[]; charts: ("failed" | "p95")[]; news: boolean; facts: string[]; machines: boolean; others: boolean };
const FIRST: Plan = {
  figures: [{ id: "at", label: "Out" }, { id: "failed", label: "Failed", trend: true }, { id: "p95", label: "p95", trend: true }],
  tag: 96, isTitled: true, broken: [], charts: ["p95"], news: false, facts: ["Commit", "Runs in", "Before it"], machines: true, others: false,
};

function OneRelease() {
  const { version } = Route.useParams();
  const { env } = useScope();
  const asked = useFn(releasePageFn, { env, version });
  const plan = usePlan("release", asked.data && planOf(asked.data), FIRST);
  const file = (page?: ReleasePage) => {
    const { title, brokeInAll = 0, now = false, start = 0, step = 60_000, at = 0 } = page ?? {};
    const isBad = brokeInAll > 0 && now;
    // An hour on each side of it: until it is known when it went out, no hour is written.
    const period = page ? [start, start + page.series.failed.length * step] as const : NO_PERIOD;
    return (
      <ChartGroup key={version} period={period} events={page ? [{ at, label: "Out", ...(isBad && { tone: "bad" as const }) }] : []}>
        <ObjectHeader kind="release" tone={isBad ? "bad" : undefined} name={page && (title || shortRelease(version))} mono={page && !title} tag={page ? <VerdictTag of={{ ...page, broke: brokeInAll }} /> : <Hole w={plan.tag} as="tag" />} menu={<ThingMenu of={releaseOf(version)} isOpen kind="secondary" />}
          facts={page ? <Figures label="This release" figures={figuresOf(page)} /> : <Figures label="This release" waiting figures={plan.figures} />}>{page ? title && <Ident as="release">{version}</Ident> : plan.isTitled && <Hole w={64} />}</ObjectHeader>
        <Split label="Around this release" rail={<><MadeBy page={page} waiting={plan.facts} />{plan.machines && <Machines machines={page?.machines} />}{plan.others && <Others others={page?.others} />}</>}>
          {plan.broken.map((each, nth) => <Broken key={nth} nth={nth} one={page?.broke[nth]} plan={each} now={now} />)}
          {plan.charts.map((which) => <Block key={which} kind="chart" title={which === "failed" ? "Failed requests" : "Time of a request"}><Plot page={page} which={which} /></Block>)}
          {plan.news && <News news={page?.news} />}
          {page && !plan.broken.length && !plan.charts.length && !plan.news && <Empty kind="release">No request around it</Empty>}
        </Split>
      </ChartGroup>
    );
  };
  return <Answer of={asked} waiting={file()}>{(page) => <><PageName>{page.title || shortRelease(page.version)}</PageName>{file(page)}</>}</Answer>;
}
const NO_PERIOD = [0, 2 * 3_600_000] as const;

function figuresOf({ before, after, at, broke, series, now, read, customers }: ReleasePage): Figure[] {
  const failed = (side: ReleasePage["before"]) => (side ? side.failed / side.calls : 0);
  return [
    { id: "at", label: "Out", value: when(at), note: when(at, "short", read) === clock(at) ? ago(at, read) : clock(at) },
    { id: "failed", label: "Failed", value: after ? share(failed(after)) : "No request", note: before && after ? `was ${share(failed(before))}` : undefined, tone: now && broke.some(({ failing }) => failing) ? "bad" : undefined, trend: series.failed },
    { id: "p95", label: "p95", value: after ? length(after.p95) : "No request", note: before && after ? `was ${length(before.p95)}` : undefined, trend: series.p95 },
    ...(after && (before?.queries || after.queries) ? [{ id: "queries", label: "Queries a request", value: rate(after.queries), note: before ? `was ${rate(before.queries)}` : undefined }] : []),
    ...(customers === null ? [] : [{ id: "customers", label: "Customers with an error", value: count(customers) }]),
  ];
}
function planOf(page: ReleasePage): Plan {
  const { broke, brokeInAll, unsure, news, machines, series, others: { fewer, born, changed } } = page;
  const isCalm = !broke.length;
  return {
    figures: toCome(figuresOf(page)), tag: brokeInAll ? 60 : unsure ? 96 : 104, isTitled: page.title !== "", broken: broke.map((one) => brokenPlan(one, false)),
    charts: [...(isCalm && series.failed.some((n) => n > 0) ? ["failed" as const] : []), ...(isCalm && series.p95.some((n) => n !== null) ? ["p95" as const] : [])],
    news: news.length > 0, facts: factsOf(page).map(([name]) => name), machines: machines.length > 0, others: fewer.length + born.length + changed.length > 0,
  };
}

function Plot({ page, which }: { page: ReleasePage | undefined; which: "failed" | "p95" }) {
  const { series, start = 0, step = 60_000 } = page ?? {};
  const drawn = which === "failed"
    ? { title: "Share of the requests that failed", kind: "steps" as const, max: series && wholeOf(series.failed), format: (n: number) => share(n), series: [{ id: "failed", label: "Failed", tone: 1 as const, values: series?.failed ?? [], fill: true }] }
    : { title: "Time of one request", kind: "line" as const, format: length, series: [{ id: "p95", label: "p95", tone: 1 as const, values: series?.p95 ?? [], fill: true }] };
  return page ? <Chart {...drawn} start={start} step={step} height={220} /> : <Chart waiting title={drawn.title} kind={drawn.kind} series={drawn.series} height={220} />;
}

type Issue = ReleasePage["news"][number];
const issueOf = ({ fp, title }: Pick<Issue, "fp" | "title">) => ({ is: "issue", id: fp, name: title }) satisfies Subject;
const issue = columnsOf<Issue>();
const NEWS: Columns<Issue> = [
  issue.accessor("title", { header: "Issue", enableSorting: false, cell: ({ row: { original } }) => <Name of={issueOf(original)} plain bare />, meta: { width: "minmax(180px, 1.3fr)" } }),
  issue.accessor("work", { header: "In", enableSorting: false, cell: ({ row: { original: { work, job } } }) => (job || work.includes(" ") ? <Name of={askerOf({ entry: work, job })} plain bare inline /> : <Ident>{work}</Ident>), meta: { width: "minmax(236px, 1fr)", phone: false, waits: "call" } }),
  issue.accessor("customers", { header: "Customers", enableSorting: false, cell: (cell) => (cell.getValue() ? count(cell.getValue()) : ""), meta: { width: "96px", align: "end", phone: false } }),
  issue.accessor("n", { header: "Errors", enableSorting: false, cell: ({ row: { original } }) => (original.back ? "Came back" : count(original.n)), meta: { width: "72px", align: "end" } }),
];
function News({ news }: { news: Issue[] | undefined }) {
  const open = useOpen();
  return <Block kind="issue" title="New issues" meta={news && count(news.length)}><Table label="New issues" fit columns={NEWS} rows={news} rowId={({ fp }) => fp} onOpen={(fp) => open({ is: "issue", id: fp })} empty="" /></Block>;
}

type Machine = ReleasePage["machines"][number];
const machine = columnsOf<Machine>();
const MACHINES: Columns<Machine> = [
  machine.accessor("name", { header: "Machine", enableSorting: false, cell: ({ row: { original } }) => <Named kind={original.service.includes("worker") ? "worker" : "service"}>{original.name}</Named>, meta: { width: "minmax(120px, 1fr)" } }),
  // They go one after the other, seconds apart.
  machine.accessor("first", { header: "First heard", enableSorting: false, cell: (cell) => clock(cell.getValue(), "second"), meta: { width: "96px", align: "end" } }),
];
const Machines = ({ machines }: { machines: Machine[] | undefined }) => <Block kind="worker" title="Went out"><Table label="Machines" fit bare columns={MACHINES} rows={machines} rowId={({ name }) => name} empty="" /></Block>;

function Others({ others }: { others: ReleasePage["others"] | undefined }) {
  const open = useOpen();
  const pace = (n: number) => (n ? `${rate(n)}/min` : "None");
  const all = others && [...others.fewer.map((one) => ({ ...one, was: pace(one.before), is: pace(one.after) })), ...others.born.map((one) => ({ ...one, was: "None", is: pace(one.after) })), ...others.changed.map((one) => ({ ...one, was: length(one.before), is: length(one.after) }))].map((one) => {
    const { kind, name, host, method, was, is } = one;
    const of: Subject = kind === "provider" ? providerOf(host) : kind === "job" ? { is: "job", name: host } : { is: "route", method, route: host };
    return { of, id: `${kind} ${method} ${host}`, name: kind === "provider" ? <Named kind="provider">{name}</Named> : <Name of={of} plain inline />, before: was, after: is } satisfies Moved & { of: Subject };
  });
  return <Block kind="clock" title="Changed too"><BeforeSince label="Changed too" rows={all} onOpen={(id) => { const found = all?.find((one) => one.id === id); if (found) open(found.of); }} /></Block>;
}
