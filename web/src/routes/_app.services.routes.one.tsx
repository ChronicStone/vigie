import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import type { PartName, Parts } from "@server/api/parts.ts";
import type { RoutePage } from "@server/api/routes.ts";
import { routePageFn } from "@web/fns/routes.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo, useZoom } from "@web/lib/go.tsx";
import { pace } from "@web/lib/rate.ts";
import { at as when, count, length, rate, share, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, Chart, ChartGroup, columnsOf, Empty, Figures, Hole, Ident, longestOf, Measure, ObjectHeader, Pairs, Read, Shares, Split, Table, Tag, ThingMenu, usePlan, type ChartSeries, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { partName, present, spentOn } from "../services/parts.tsx";
import { Culprit, Fault, isWrong, nameOf, OneCall, routeOf, sinceOf, STORY, storyOf, type Story } from "../services/route.tsx";
import { arrow, toCome } from "../services/plan.ts";
import { useWithin } from "@web/lib/known.ts";
import { Team } from "../shell/team.tsx";
import { written } from "@web/lib/write.ts";
import { PageName } from "../shell/bar.tsx";

const ABOUT = ["calls", "failed", "p95", "queries"] as const;
type About = (typeof ABOUT)[number];
const search = z.object({ method: z.string().catch("GET"), route: z.string().catch(""), about: z.enum(ABOUT).optional().catch(undefined) });
export const Route = createFileRoute("/_app/services/routes/one")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, component: OneRoute });

const LIST = { calls: "latest", p95: "slow", failed: "failed", queries: "queries" } as const;
const TITLE: Record<About, string> = { calls: "Latest requests", p95: "Slowest requests", failed: "Failed requests", queries: "Most queries" };
const NONE: Record<About, string> = { calls: "No request", p95: "No request", failed: "No request failed", queries: "No request ran a query" };
const DRAWN: Record<About, string> = { calls: "Requests", p95: "Time of a request", failed: "Failed", queries: "Queries a request" };

/** What stands on the page of a route, for the next time it waits. */
type Plan = { figures: FigureToCome[]; tag: boolean; act: boolean; story: Story; waits: PartName[]; says: boolean; own: number; release: string[]; machines: boolean; pressed: boolean };
const FIRST: Plan = {
  figures: [{ id: "calls", label: "Requests a minute", trend: true }, { id: "failed", label: "Failed", trend: true }, { id: "p95", label: "p95", trend: true }, { id: "queries", label: "Queries a request", trend: true }],
  tag: false, act: false, story: STORY, waits: ["database"], says: false, own: 0, release: [], machines: true, pressed: false,
};

function OneRoute() {
  const { at: { method, route, about = "p95" }, step } = useAddress(Route);
  const { from, to, custom } = useScope();
  const zoom = useZoom();
  const named = [`${method} ${route}`, route];
  const within = useWithin({ route: named });
  const asked = useScoped(routePageFn, { method, route, calls: LIST[about] }, { moves: ["calls"] });
  const page = asked.data;
  const plan = usePlan("route", page && planOf(page, [from, to], within), FIRST);
  const of = routeOf({ method, route });
  const file = (page?: RoutePage) => {
    const fault = page?.fault ?? null;
    const releases = page?.releases.map(({ at, version }) => ({ at, label: shortRelease(version), ...(isWrong(fault) && sinceOf(page)?.version === version && { tone: "bad" as const }) }));
    const common = { label: "This route", value: about, onChange: (next: string) => step({ about: next === "p95" ? undefined : (next as About) }) };
    return (
      <ChartGroup key={nameOf(of)} period={[from, to]} events={releases} now={custom ? undefined : to} onZoom={zoom}>
        <ObjectHeader kind="service" tone={isWrong(fault) ? "bad" : undefined} name={nameOf(of)} mono tag={page ? <><Fault fault={fault} />{within > 0 && !isWrong(fault) && page.p95 > within && <Tag>Slow</Tag>}<Team route={named} /></> : plan.tag && <Hole w={80} as="tag" />} menu={<ThingMenu of={of} isOpen kind="secondary" />} actions={page ? <Act route={page} /> : plan.act && <Hole w={96} as="control" />}
          facts={page ? <Figures {...common} figures={figuresOf(page, [from, to])} /> : <Figures {...common} waiting figures={plan.figures} />} />
        <Split label="Around this route" rail={<Around route={page} plan={plan} />}>
          <Block kind="chart" title={DRAWN[about]}><Plot route={page} about={about} within={within} waits={plan.waits} /></Block>
          <Block kind="traces" title={TITLE[about]} actions={<ButtonLink render={<Go to="/traces" search={{ q: route }} />}>All requests</ButtonLink>}>
            <Calls route={page} about={about} plan={plan} />
          </Block>
        </Split>
      </ChartGroup>
    );
  };
  return <><PageName>{nameOf(of)}</PageName><Answer of={asked} waiting={file()}>{file}</Answer></>;
}

function figuresOf(route: RoutePage, period: readonly [number, number]): Figure[] {
  const { series, start, change, previous, fault } = route;
  const read = <T,>(values: readonly (T | null)[], say: (value: T) => string) => (time: number) => { const value = values[Math.floor((time - start) / route.step)]; return value === null || value === undefined ? null : { value: say(value) }; };
  const minutes = route.step / 60_000;
  // A figure is of the whole period, as in every list. What the release did to it stands beside it.
  return [
    { id: "calls", ...pace("Requests", route.perMinute, period, previous?.perMinute), trend: series.calls.slice(0, -1), at: read(series.calls, (n) => rate(n / minutes)) },
    { id: "failed", label: "Failed", value: share(route.failed / route.calls), note: change?.failing ? arrow(share(change.before.failed / change.before.calls), share(change.after.failed / change.after.calls)) : route.failed ? times(route.failed, "request") : undefined, tone: fault?.kind === "failing" ? "bad" : undefined, trend: series.failed, at: read(series.failed, count) },
    { id: "p95", label: "p95", value: length(route.p95), note: change?.slower ? arrow(length(change.before.p95), length(change.after.p95)) : previous ? `was ${length(previous.p95)}` : undefined, trend: series.p95, at: read(series.p95, length) },
    ...(route.queries > 0 ? [{ id: "queries", label: "Queries a request", value: count(route.queries), note: change?.queries ? arrow(count(change.before.queries), count(change.after.queries)) : undefined, tone: fault?.kind === "queries" ? "bad" : undefined, trend: series.queries, at: read(series.queries, count) } satisfies Figure] : []),
  ];
}

function planOf(route: RoutePage, period: readonly [number, number], within: number): Plan {
  const own = route.list.find(({ columns }) => columns?.length)?.columns ?? [];
  return {
    figures: toCome(figuresOf(route, period)),
    tag: route.fault !== null || (within > 0 && route.p95 > within),
    act: actOf(route) !== null,
    story: storyOf(route),
    waits: waitsOf(route.series.parts),
    says: route.list.some(({ says }) => says), own: own.length,
    release: releaseOf(route)?.map(([name]) => name) ?? [],
    machines: route.machines.length > 0, pressed: route.pressure !== null,
  };
}

/** What a call waits for, under its p95: its own code is what is left. */
const waitsOf = (parts: readonly (Parts | null)[]) => present(parts).filter((part) => part !== "code" && part !== "cache");
/** Of a call of the whole period: a step counts as much as it had calls. */
function averageOf({ parts, calls }: RoutePage["series"], part: PartName) {
  const steps = parts.flatMap((one, i) => (one ? [[one[part], calls[i] ?? 0] as const] : []));
  return steps.reduce((sum, [took, n]) => sum + took * n, 0) / Math.max(1, steps.reduce((sum, [, n]) => sum + n, 0));
}
/** The shades they have in every bar of time. */
const WAITED = { code: 7, database: 1, provider: 2, cache: 6 } as const satisfies Record<PartName, ChartSeries["tone"]>;
function Plot({ route, about, within, waits }: { route: RoutePage | undefined; about: About; within: number; waits: readonly PartName[] }) {
  const fault = route?.fault?.kind;
  const { series, start = 0, step = 60_000 } = route ?? {};
  const drawn: { title: string; kind: "line" | "steps" | "count" | "bars"; series: ChartSeries[] } = {
    calls: { title: "Requests", kind: "count" as const, series: [{ id: "calls", label: "Requests", tone: 1 as const, values: series?.calls ?? [] }] },
    failed: { title: "Failed requests", kind: "bars" as const, series: [{ id: "failed", label: "Failed", tone: "bad" as const, values: series?.failed ?? [] }] },
    queries: { title: "Queries a request", kind: "steps" as const, series: [{ id: "queries", label: "Queries", tone: fault === "queries" ? ("bad" as const) : (1 as const), values: series?.queries ?? [], whole: route?.queries, fill: true }] },
    p95: { title: "p95, and what an average request waits for", kind: "line" as const, series: [{ id: "p95", label: "p95", tone: 5 as const, values: series?.p95 ?? [], whole: route?.p95, fill: true }, ...waits.map((part) => ({ id: part, label: `${partName(part)}, average`, tone: WAITED[part], values: series?.parts.map((one) => one && one[part]) ?? [], whole: route && averageOf(route.series, part) }))] },
  }[about];
  if (!route) return <Chart waiting {...drawn} height={220} names />;
  return <Chart {...drawn} start={start} step={step} height={220} names {...(about === "p95" && { format: length, limit: within ? { value: within, label: `at most ${length(within)}` } : undefined })} />;
}

type Call = RoutePage["list"][number];
const call = columnsOf<Call>();
function Calls({ route, about, plan }: { route: RoutePage | undefined; about: About; plan: Plan }) {
  const go = useGo();
  const rows = route?.listed === LIST[about] ? route.list : undefined;
  const most = longestOf(route?.list.map(({ took }) => took) ?? []);
  const own = route?.list.find(({ columns }) => columns?.length)?.columns?.map(({ label }) => label) ?? Array.from({ length: plan.own }, () => "");
  const columns: Columns<Call> = [
    call.accessor("at", { header: "At", enableSorting: false, cell: (cell) => when(cell.getValue(), "full"), meta: { width: "132px", phone: "124px", waits: "word" } }),
    ...(plan.says ? [call.accessor((one) => one.says ?? "", { id: "says", header: "Request", enableSorting: false, meta: { width: "minmax(160px, 1.6fr)" } })] : []),
    ...own.map((label, nth) => call.accessor((one) => { const fact = one.columns?.find((each) => each.label === label); return fact?.hidden ? "Hidden" : written(fact?.value, fact); }, { id: `own ${nth}`, header: label, enableSorting: false, meta: { width: "minmax(90px, 0.8fr)", phone: false as const } })),
    call.accessor("customer", { header: "Customer", enableSorting: false, meta: { width: "minmax(140px, 1.6fr)", waits: "word" } }),
    ...(about === "queries" ? [call.accessor("queries", { header: "Queries", enableSorting: false, meta: { width: "84px", align: "end" } })] : about === "failed" || about === "calls" ? [call.accessor("status", { header: "Status", enableSorting: false, cell: (cell) => <Read as="status">{String(cell.getValue())}</Read>, meta: { width: "76px", align: "end" } })] : []),
    call.accessor((one) => one.took, { id: "parts", header: "Time", enableSorting: false, cell: ({ row }) => <Shares parts={spentOn(row.original.parts)} of={most} format={length} />, meta: { width: "minmax(96px, 1fr)", phone: false, waits: "bar" } }),
    call.accessor("took", { header: "Took", enableSorting: false, cell: (cell) => length(cell.getValue()), meta: { width: "88px", align: "end" } }),
  ];
  return <Table label={TITLE[about]} fit columns={columns} rows={rows} rowId={({ trace, at, took }) => trace || `${at} ${took}`} onOpen={(id) => { if (route?.list.some(({ trace }) => trace === id)) go(toOf({ is: "trace", id }).to); }} empty={<Empty>{NONE[about]}</Empty>} />;
}

/** The one thing to do about it, when something is wrong. */
const actOf = ({ fault, issue, repeated }: RoutePage) => (issue && fault?.kind === "failing" ? { label: "Open issue", to: toOf({ is: "issue", id: issue.fp }).to } : repeated && fault?.kind === "queries" ? { label: "Open query", to: toOf({ is: "query", hash: repeated.hash }).to } : null);
function Act({ route }: { route: RoutePage }) {
  const act = actOf(route);
  return act && <ButtonLink kind="primary" render={<Go to={act.to} />}>{act.label}</ButtonLink>;
}

type Machine = RoutePage["machines"][number];
const machine = columnsOf<Machine>();
const machinesOf = (minutes: number): Columns<Machine> => [
  machine.accessor("name", { header: "Machine", enableSorting: false, meta: { width: "minmax(110px, 1fr)" } }),
  machine.accessor("calls", { header: "Requests/min", enableSorting: false, cell: (cell) => rate(cell.getValue() / minutes), meta: { width: "112px", align: "end" } }),
  machine.accessor("p95", { header: "p95", enableSorting: false, cell: (cell) => length(cell.getValue()), meta: { width: "84px", align: "end" } }),
];
type Answered = RoutePage["statuses"][number];
const answered = columnsOf<Answered>();
const ANSWERS: Columns<Answered> = [
  answered.accessor("status", { header: "Status", enableSorting: false, cell: (cell) => <Read as="status">{String(cell.getValue())}</Read>, meta: { width: "76px", waits: "figure" } }),
  answered.accessor("why", { header: "Reason", enableSorting: false, meta: { width: "minmax(100px, 1fr)" } }),
  answered.accessor("n", { header: "Requests", enableSorting: false, cell: (cell) => count(cell.getValue()), meta: { width: "90px", align: "end" } }),
];

/** What the last release did to it. */
function releaseOf(route: RoutePage): (readonly [string, string])[] | null {
  const { change } = route;
  if (!change || !(change.slower || change.failing || change.queries || sinceOf(route))) return null;
  const { before, after } = change;
  return [
    ["Live since", when(change.at)],
    ...(change.failing ? [["Failed", arrow(share(before.failed / before.calls), share(after.failed / after.calls))] as const] : []),
    ...(change.slower ? [["p95", arrow(length(before.p95), length(after.p95))] as const] : []),
    ...(change.queries ? [["Queries a request", arrow(count(before.queries), count(after.queries))] as const] : []),
  ];
}

function Around({ route, plan }: { route: RoutePage | undefined; plan: Plan }) {
  const did = route && releaseOf(route);
  const minutes = route ? Math.max(15, (route.step * route.series.calls.length) / 60_000 / 6) : 1;
  return (
    <>
      <Culprit route={route} story={plan.story} />
      <OneCall route={route} story={plan.story} />
      {route ? did && <Block kind="release" title="Release" meta={<Ident as="release">{route.change!.version}</Ident>} actions={<ButtonLink render={<Go to={toOf({ is: "release", name: route.change!.version }).to} />}>Open</ButtonLink>}><Pairs rows={did} /></Block>
        : plan.release.length > 0 && <Block kind="release" title="Release"><Pairs waiting={plan.release} /></Block>}
      <Block kind="message" title="Answers"><Table label="Answers by status" fit columns={ANSWERS} rows={route?.statuses} rowId={(one) => String(one.status)} empty="" /></Block>
      {plan.machines && (
        <Block kind="worker" title="Machines">
          {plan.pressed && (route?.pressure ? <Measure value={length(route.pressure.held)} label="under pressure" aside={`${length(route.pressure.free)} otherwise`} /> : <Measure />)}
          <Table label="Machines" fit columns={machinesOf(minutes)} rows={route?.machines} rowId={(one) => one.name} empty="" />
        </Block>
      )}
    </>
  );
}
