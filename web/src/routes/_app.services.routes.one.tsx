import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import type { PartName, Parts as Parted } from "@server/api/parts.ts";
import type { RoutePage } from "@server/api/routes.ts";
import { routePageFn } from "@web/fns/routes.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo, useOpen, useZoom } from "@web/lib/go.tsx";
import { isSeldom, paceOf, ratesOf } from "@web/lib/rate.ts";
import { at as when, count, length, rate, share } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Block, ButtonLink, Chart, ChartGroup, columnsOf, Empty, Figures, Hole, longestOf, Measure, ObjectHeader, Parts, Read, Shares, Sheet, Table, Tag, ThingMenu, TimeLanes, usePlan, type ChartSeries, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { partName, present, spentOn } from "../services/parts.tsx";
import { Brought, namesOf, type Did } from "../services/brought.tsx";
import { CallLanes } from "../services/call.tsx";
import { Culprit, Fault, isWrong, nameOf, routeOf, sinceOf, STORY, storyOf, WrittenAt, type Story } from "../services/route.tsx";
import { arrow, toCome, was } from "../services/plan.ts";
import { useWithin } from "@web/lib/known.ts";
import { Team } from "../shell/team.tsx";
import { written } from "@web/lib/write.ts";
import { PageName } from "../shell/bar.tsx";
import { OneThing } from "../shell/one-thing.tsx";

const ABOUT = ["calls", "failed", "p95", "queries"] as const;
type About = (typeof ABOUT)[number];
const search = z.object({ method: z.string().catch("GET"), route: z.string().catch(""), about: z.enum(ABOUT).optional().catch(undefined) });
export const Route = createFileRoute("/_app/services/routes/one")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, component: OneRoute });

const LIST = { calls: "latest", p95: "slow", failed: "failed", queries: "queries" } as const;
const TITLE: Record<About, string> = { calls: "Latest requests", p95: "Slowest requests", failed: "Failed requests", queries: "Most queries" };
const NONE: Record<About, string> = { calls: "No request", p95: "No request", failed: "No request failed", queries: "No request ran a query" };

/** What stands on the page of a route, for the next time it waits. */
type Plan = { figures: FigureToCome[]; tag: boolean; act: boolean; story: Story; waits: PartName[]; says: boolean; own: number; release: string[]; machines: boolean; pressed: boolean; isSeldom: boolean };
const FIRST: Plan = {
  figures: [{ id: "calls", label: "Requests" }, { id: "failed", label: "Failed" }, { id: "p95", label: "p95" }, { id: "queries", label: "Queries a request" }],
  tag: false, act: false, story: STORY, waits: ["database"], says: false, own: 0, release: [], machines: true, pressed: false, isSeldom: false,
};

function OneRoute() {
  const { at: { method, route, about = "p95" }, step } = useAddress(Route);
  const { from, to, custom } = useScope();
  const zoom = useZoom();
  const narrow = useNarrow();
  const named = [`${method} ${route}`, route];
  const within = useWithin({ route: named });
  const asked = useScoped(routePageFn, { method, route, calls: LIST[about] }, { moves: ["calls"] });
  const kept = usePlan("route", asked.data && planOf(asked.data, [from, to], within), FIRST);
  const of = routeOf({ method, route });
  const file = (page?: RoutePage, known?: RoutePage) => {
    // With nothing in the period, what stands is what is known of it.
    const isStill = known !== undefined && !page;
    const plan = isStill ? planOf(known, [from, to], within) : kept;
    const listed = isStill ? "calls" : about;
    const waits = !known;
    const fault = page?.fault ?? null;
    const release = page && releaseOf(page);
    const events = page?.releases.map(({ at, version }) => ({ at, label: shortRelease(version), ...(release?.version === version && release.did.some(([, , isBad]) => isBad) && { tone: "bad" as const }) }));
    const common = { label: "This route", value: about, onChange: (next: string) => step({ about: next === "p95" ? undefined : (next as About) }) };
    return (
      <ChartGroup key={nameOf(of)} period={[from, to]} events={events} now={custom ? undefined : to} onZoom={zoom}>
        <ObjectHeader kind="service" tone={isWrong(fault) ? "bad" : undefined} name={nameOf(of)} mono
          tag={<>{page ? <><Fault fault={fault} />{within > 0 && !isWrong(fault) && page.p95 > within && <Tag>Slow</Tag>}</> : waits && plan.tag && <Hole w={80} as="tag" />}{known && <Team route={named} />}</>}
          menu={known ? <ThingMenu of={of} isOpen kind="secondary" /> : "waits"} actions={page ? <Act route={page} /> : waits && plan.act && <Hole w={96} as="control" />}
          facts={page ? <Figures {...common} figures={figuresOf(page, [from, to])} /> : <Figures {...common} waiting figures={plan.figures} />} />
        <Sheet fills>
          <Parts span={8}>
            <Plot route={page} about={about} plan={plan} period={[from, to]} />
            <Block kind="traces" title="Where time goes" actions={known ? known.call?.lanes && <ButtonLink render={<Go {...toOf({ is: "trace", id: known.call.trace })} />}>Open trace</ButtonLink> : <Hole w={92} as="control" />}>
              {known ? <CallLanes label={ONE} call={known.call} one={known.call?.isUsual ? "Usual" : "One"} /> : <TimeLanes waiting label={ONE} />}
            </Block>
          </Parts>
          <Parts span={4}>
            {(page || waits) && <Culprit route={page} story={plan.story} />}
            <Block kind="clock" title={TITLE[listed]} meta={isStill ? "30 days" : undefined} actions={<ButtonLink render={<Go to="/traces" search={{ q: route }} />}>All</ButtonLink>}><Calls route={isStill ? known : page} about={listed} plan={plan} /></Block>
            <Brought of={release} waiting={waits ? plan.release : []} />
          </Parts>
        </Sheet>
        <Sheet>
          <Parts span={isStill ? 12 : 8}>
            <WrittenAt route={known} story={plan.story} />
            {!isStill && <Block kind="chart" title="Time by part"><ByPart route={page} within={within} waits={plan.waits} /></Block>}
            {/* A phone has room for no more of them than the list over it says, unless they say something of themselves. */}
            {!isStill && (!narrow || plan.says) && <Block kind="traces" title="Request by request"><EachCall route={page} about={about} plan={plan} /></Block>}
          </Parts>
          {!isStill && <Parts span={4}><Around route={page} plan={plan} /></Parts>}
        </Sheet>
      </ChartGroup>
    );
  };
  return <><PageName>{nameOf(of)}</PageName><OneThing of={asked} fn={routePageFn} asks={{ method, route, calls: "latest" }} last={({ list }) => list[0]?.at}>{file}</OneThing></>;
}
const ONE = "One request";

/** Facts in one strip: the chosen one is drawn under it, and its requests stand beside. A figure is of the whole period, and what it was is before the release that changed it, or else the period before. */
function figuresOf(route: RoutePage, period: readonly [number, number]): Figure[] {
  const { series, start, change, previous, fault } = route;
  const read = <T,>(values: readonly (T | null)[], say: (value: T) => string) => (time: number) => { const value = values[Math.floor((time - start) / route.step)]; return value === null || value === undefined ? null : { value: say(value) }; };
  const [calls, failed] = [drawnCalls(route, period), share(route.failed / route.calls)];
  const before = change?.failing ? change.before.failed / change.before.calls : previous?.failed;
  const p95 = change?.slower ? change.before.p95 : previous?.p95;
  return [
    { id: "calls", ...paceOf("Requests", route.perMinute, period, previous?.perMinute), at: read(calls.values, calls.format) },
    { id: "failed", label: "Failed", value: failed, note: before !== undefined && share(before) !== failed ? was(share(before), failed) : undefined, tone: fault?.kind === "failing" ? "bad" : undefined, at: read(series.failed, count) },
    { id: "p95", label: "p95", value: length(route.p95), note: p95 === undefined ? undefined : was(length(p95), length(route.p95)), at: read(series.p95, length) },
    ...(route.queries > 0 ? [{ id: "queries", label: "Queries a request", value: count(route.queries), note: change?.queries ? was(count(change.before.queries), count(route.queries)) : undefined, tone: fault?.kind === "queries" ? "bad" : undefined, at: read(series.queries, count) } satisfies Figure] : []),
  ];
}
/** A minute, or as they came when they are few. */
const drawnCalls = ({ perMinute, series, start, step }: RoutePage, period: readonly [number, number]) => (isSeldom(perMinute) ? { values: series.calls, format: count } : { values: ratesOf({ start, step, values: series.calls }, period), format: rate });

function planOf(route: RoutePage, period: readonly [number, number], within: number): Plan {
  const own = route.list.find(({ columns }) => columns?.length)?.columns ?? [];
  return {
    figures: toCome(figuresOf(route, period)),
    tag: route.fault !== null || (within > 0 && route.p95 > within),
    act: actOf(route) !== null,
    story: storyOf(route),
    waits: waitsOf(route.series.parts),
    says: route.list.some(({ says }) => says), own: own.length,
    release: namesOf(releaseOf(route)),
    machines: route.machines.length > 0, pressed: route.pressure !== null, isSeldom: isSeldom(route.perMinute),
  };
}

function Plot({ route, about, plan, period }: { route: RoutePage | undefined; about: About; plan: Plan; period: readonly [number, number] }) {
  const { series, start = 0, step = 60_000 } = route ?? {};
  const calls = route && drawnCalls(route, period);
  const drawn: { title: string; kind: "line" | "steps" | "count" | "bars"; format?: (value: number) => string; series: ChartSeries[] } = {
    calls: { title: plan.isSeldom ? "Requests" : "Requests a minute", kind: plan.isSeldom ? "count" as const : "line" as const, format: calls?.format, series: [{ id: "calls", label: "Requests", tone: 1 as const, values: calls?.values ?? [], fill: true }] },
    failed: { title: "Failed requests", kind: "bars" as const, series: [{ id: "failed", label: "Failed", tone: "bad" as const, values: series?.failed ?? [] }] },
    p95: { title: "Time of a request", kind: "steps" as const, format: length, series: [{ id: "p95", label: "p95", tone: 1 as const, values: series?.p95 ?? [], fill: true }] },
    queries: { title: "Queries a request", kind: "steps" as const, series: [{ id: "queries", label: "Queries", tone: 1 as const, values: series?.queries ?? [], fill: true }] },
  }[about];
  const common = { height: 228, quiet: true, names: true } as const;
  return <Block fills kind="chart" title={drawn.title}>{route ? <Chart {...drawn} {...common} start={start} step={step} /> : <Chart waiting title={drawn.title} kind={drawn.kind} series={drawn.series} {...common} />}</Block>;
}

/** What a call waits for, under its p95: its own code is what is left. */
const waitsOf = (parts: readonly (Parted | null)[]) => present(parts).filter((part) => part !== "code" && part !== "cache");
/** Of a call of the whole period: a step counts as much as it had calls. */
function averageOf({ parts, calls }: RoutePage["series"], part: PartName) {
  const steps = parts.flatMap((one, i) => (one ? [[one[part], calls[i] ?? 0] as const] : []));
  return steps.reduce((sum, [took, n]) => sum + took * n, 0) / Math.max(1, steps.reduce((sum, [, n]) => sum + n, 0));
}
/** The shades they have in every bar of time. */
const WAITED = { code: 7, database: 1, provider: 2, cache: 6 } as const satisfies Record<PartName, ChartSeries["tone"]>;
function ByPart({ route, within, waits }: { route: RoutePage | undefined; within: number; waits: readonly PartName[] }) {
  const drawn: { title: string; kind: "line"; height: number; series: ChartSeries[] } = {
    title: "p95, and what an average request waits for", kind: "line", height: 180,
    series: [{ id: "p95", label: "p95", tone: 5, values: route?.series.p95 ?? [], whole: route?.p95, fill: true }, ...waits.map((part) => ({ id: part, label: `${partName(part)}, average`, tone: WAITED[part], values: route?.series.parts.map((one) => one && one[part]) ?? [], whole: route && averageOf(route.series, part) }))],
  };
  if (!route) return <Chart waiting {...drawn} names />;
  return <Chart {...drawn} start={route.start} step={route.step} names format={length} limit={within ? { value: within, label: `at most ${length(within)}` } : undefined} />;
}

type Call = RoutePage["list"][number];
const call = columnsOf<Call>();
type Listed = { route: RoutePage | undefined; about: About; plan: Plan };
/** To the minute today, and the day before that. */
const callsOf = (about: About): Columns<Call> => [
  call.accessor("at", { header: "At", enableSorting: false, cell: (cell) => when(cell.getValue(), "short"), meta: { width: "88px", phone: "68px", waits: "word", quiet: true } }),
  call.accessor("customer", { header: "Customer", enableSorting: false, meta: { width: "minmax(120px, 1fr)", waits: "word" } }),
  about === "queries"
    ? call.accessor("queries", { header: "Queries", enableSorting: false, cell: (cell) => <strong>{count(cell.getValue())}</strong>, meta: { width: "88px", align: "end" } })
    : call.accessor("took", { header: "Took", enableSorting: false, cell: (cell) => <strong><Amount>{length(cell.getValue())}</Amount></strong>, meta: { width: "96px", phone: "92px", align: "end" } }),
];
/** Beside the chart, the requests of the chosen figure: as many as leave room for what stands around them. */
function Calls({ route, about, plan }: Listed) {
  const open = useOpen();
  const rows = route?.listed === LIST[about] ? route.list : undefined;
  const { culprit } = route ? storyOf(route) : plan.story;
  const most = 10 - (culprit ? 3 + Math.max(0, Math.ceil((culprit.lines - 4) / 2)) : 0) + ((route ? releaseOf(route) : plan.release.length) ? 0 : 4);
  return <Table label={TITLE[about]} fit first={most} most={most} columns={callsOf(about)} rows={rows} rowId={idOf} onOpen={(id) => open({ is: "trace", id })} empty={<Empty>{NONE[about]}</Empty>} />;
}
const idOf = ({ trace, at, took }: Call) => trace || `${at} ${took}`;

/** The same ones with all they say of themselves, and what each of them waited for. */
function EachCall({ route, about, plan }: Listed) {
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
  return <Table label="Request by request" fit most={12} columns={columns} rows={rows} rowId={idOf} onOpen={(id) => { if (route?.list.some(({ trace }) => trace === id)) go(toOf({ is: "trace", id }).to); }} empty={<Empty>{NONE[about]}</Empty>} />;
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

/** What the last release did to it. In the red only what it broke. */
function releaseOf(route: RoutePage): Did | null {
  const { change, fault } = route;
  if (!change || !(change.slower || change.failing || change.queries || sinceOf(route))) return null;
  const { before, after } = change;
  return {
    version: change.version, at: change.at,
    did: [
      ["Failed", arrow(share(before.failed / before.calls), share(after.failed / after.calls)), change.failing],
      ["p95", arrow(length(before.p95), length(after.p95))],
      ...(before.queries || after.queries ? [["Queries a request", arrow(count(before.queries), count(after.queries)), fault?.kind === "queries"] as const] : []),
    ],
  };
}

/** What it answered, and where it runs. */
function Around({ route, plan }: { route: RoutePage | undefined; plan: Plan }) {
  const minutes = route ? Math.max(15, (route.step * route.series.calls.length) / 60_000 / 6) : 1;
  return (
    <>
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
