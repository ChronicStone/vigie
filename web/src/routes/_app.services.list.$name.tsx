import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import { use, type ReactNode } from "react";
import type { ServicePage, Work, Worked } from "@server/api/services.ts";
import { servicePageFn } from "@web/fns/services.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo, useZoom } from "@web/lib/go.tsx";
import { paceOf, rate } from "@web/lib/rate.ts";
import { at as when, count, figure, length, share } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { type Address, toOf } from "@web/lib/subject.ts";
import { typed } from "@web/lib/words.ts";
import { Block, ButtonLink, Chart, ChartGroup, columnsOf, Compared, Figures, Hole, Ident, Line, Lines, MenuItem, Name, Named, Page, Parts, QuietBand, Read, Sheet, Table, Tabs, Tag, ThingMenu, usePlan, type ChartEvent, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { cleanTop } from "../kit/chart/scale.ts";
import { useNarrow } from "../kit/media.ts";
import { CodeOf } from "../services/code.tsx";
import { toCome, was } from "../services/plan.ts";
import { providerOf } from "../services/provider.tsx";
import { releaseOf, VerdictTag } from "../services/release.tsx";
import { cpuOf, DOES, kindOf, lostOf, machineOf, Machines, pageOf, type Said, saidOf, serviceOf, ServiceTag, sizeOf, tagWide, workerOf } from "../services/service.tsx";
import { askerOf } from "../services/said.ts";
import { PageName } from "../shell/bar.tsx";
import { OneThing } from "../shell/one-thing.tsx";

const CHARTS = ["cpu", "heap", "loop", "memory", "connections", "busy"] as const;
const search = z.object({ view: z.enum(["code"]).optional().catch(undefined), by: z.enum(["function"]).optional().catch(undefined), fn: z.string().optional().catch(undefined), q: typed, gauge: z.enum(CHARTS).optional().catch(undefined) });
export const Route = createFileRoute("/_app/services/list/$name")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: OneService });

function OneService() {
  const { name } = Route.useParams();
  return <><PageName>{name}</PageName><Service key={name} name={name} /></>;
}

/** What it is busy with and what it waits for are eleven lines at most. Its releases take what is left of the height, two at least and five at most. */
const BESIDE = 13;
/** So many machines are each drawn. More of them are rows, under what they did together. */
const DRAWN = 3;
/** The plot of each: one, two or three of them are as high together. */
const TALL = [0, 482, 209, 118] as const;
/** Of what they say of themselves, so many stand under them. All of it is under the fold. */
const CARDS = 3;
type Gauge = (typeof CHARTS)[number];
const GAUGES: Record<Gauge, { title: string; format: (value: number) => string }> = {
  cpu: { title: "CPU", format: cpuOf }, heap: { title: "Heap", format: sizeOf }, loop: { title: "Loop delay", format: length },
  memory: { title: "Memory", format: sizeOf }, connections: { title: "Connections", format: (n) => count(n) }, busy: { title: "Loop busy", format: cpuOf },
};
/** What stands on the page of a service, for the next time it waits. `drawn`: how many of its machines are. */
type Plan = { tag: number; figures: FigureToCome[]; drawn: number; said: Said | null; gauges: (FigureToCome & { id: Gauge; /** How many machines say it. */ lines: number })[]; busy: boolean; waits: boolean; code: boolean; releases: boolean };
const FIRST: Plan = {
  tag: 0, figures: [{ id: "work", label: "Requests" }, { id: "failed", label: "Failed" }, { id: "p95", label: "p95" }, { id: "release", label: "Release" }],
  drawn: 2, said: { service: false, state: false, runtime: true, release: null }, gauges: (["cpu", "heap", "loop"] as const).map((id) => ({ id, label: GAUGES[id].title, trend: true, lines: 2 })), busy: true, waits: true, code: true, releases: true,
};
/** Those that run. When none does, those that did. */
const thereOf = ({ machines }: ServicePage) => { const running = machines.filter(({ stopped }) => !stopped); return running.length ? running : machines; };
function planOf(page: ServicePage, period: readonly [number, number]): Plan {
  const { fault, machines, lines, busy, waits, code, releases } = page;
  const there = thereOf(page).length;
  return {
    tag: tagWide(fault), figures: toCome(figuresOf(page, period)), drawn: there <= DRAWN ? there : 0, said: machines.length ? saidOf(machines, true) : null,
    gauges: toCome(gaugesOf(page)).map((one) => ({ ...one, id: one.id as Gauge, lines: lines[one.id as Gauge].length })),
    busy: busy.length > 0, waits: waits.length > 0, code: code.length > 0, releases: releases.shown.length > 0,
  };
}

/** What a curve says under the cursor. */
const readAt = (start: number, step: number, values: readonly (number | null)[], say: (value: number) => string) => (time: number) => { const value = values[Math.floor((time - start) / step)]; return value === null || value === undefined ? null : { value: say(value) }; };
/** What there was in each minute, whatever the length of a step. */
const aMinute = (values: readonly (number | null)[], step: number) => values.map((value) => value && value / (step / 60_000));

const versionOf = ({ version }: ServicePage): Figure[] => (version ? [{ id: "release", label: "Release", value: shortRelease(version), as: "release" }] : []);
/** With nothing in the period, the release it runs is still known. */
const stillOf = (known: ServicePage): (Figure | FigureToCome)[] => [{ id: "work", label: DOES[known.work] }, ...(known.work === "events" ? [] : [{ id: "failed", label: "Failed" }, { id: "p95", label: "p95" }]), ...versionOf(known)];
function figuresOf(one: ServicePage, period: readonly [number, number]): Figure[] {
  const { work, previous, series, start, step } = one;
  const read = (values: readonly (number | null)[], say: (value: number) => string) => readAt(start, step, values, say);
  const [failed, p95] = [one.failed ? share(one.failed) : "0", length(one.p95 ?? 0)];
  return [
    { id: "work", ...paceOf(DOES[work], one.perMinute, period, previous?.perMinute), at: read(series.work, (n) => rate(n / (step / 60_000))) },
    ...(work === "events" ? [] : [
      { id: "failed", label: "Failed", value: failed, note: previous && share(previous.failed) !== share(one.failed) ? was(share(previous.failed), failed) : undefined, tone: one.failing ? "bad" as const : undefined, at: read(series.failed, count) },
      { id: "p95", label: "p95", value: p95, note: previous ? was(length(previous.p95), p95) : undefined, at: read(series.p95, length) },
    ]),
    ...versionOf(one),
  ];
}

function Service({ name }: { name: string }) {
  const { at: { view, by, fn, q, gauge }, step, set } = useAddress(Route);
  const asked = useScoped(servicePageFn, { name });
  const { from, to, custom } = useScope();
  const zoom = useZoom();
  const kept = usePlan("service", asked.data && planOf(asked.data, [from, to]), FIRST);
  const file = (one?: ServicePage, known?: ServicePage) => {
    // With nothing in the period, what stands is what is known of it.
    const isStill = known !== undefined && !one;
    const plan = isStill ? planOf(known, [from, to]) : kept;
    // What its machines said of themselves is of the period: with nothing in it, there is nothing to say.
    const gauges = isStill ? [] : plan.gauges;
    const lost = lostOf(one?.fault);
    const events: ChartEvent[] = [...(one?.releases.inPeriod.map(({ at, version }) => ({ at, label: shortRelease(version) })) ?? []), ...(lost && lost.since >= from ? [{ at: lost.since, label: `${lost.machine} stops`, tone: "bad" as const }] : [])];
    const isBeside = plan.busy || plan.waits || plan.releases;
    return (
      <ChartGroup period={[from, to]} events={events} now={custom ? undefined : to} onZoom={zoom}>
        <Top name={name} one={one} plan={plan} view={view ?? "overview"} onView={(next) => step({ view: next === "code" ? "code" : undefined, by: undefined, fn: undefined, q: undefined })}>
          {known ? <Figures label="This service" figures={one ? figuresOf(one, [from, to]) : stillOf(known)} /> : <Figures label="This service" waiting figures={plan.figures} />}
        </Top>
        {view === "code" ? <CodeOf name={name} by={by} fn={fn} q={q} step={step} set={set} /> : <>
          <Sheet fills>
            <Parts span={isBeside ? 8 : 12}>
              {plan.drawn === 0 && <Block kind="chart" title={known ? DOES[known.work] : plan.figures[0]?.label ?? DOES.events} fills={!plan.said}><Did name="All of it" page={one} height={plan.said ? 200 : 320} /></Block>}
              {plan.said && <Machines machines={known?.machines} does={new Map(known && [[name, known.work]])} said={plan.said} drawn={plan.drawn > 0 ? <EachMachine page={known} many={plan.drawn} isStill={isStill} /> : undefined} />}
              {gauges.length > 0 && <Cards page={one} plan={gauges.slice(0, CARDS)} />}
            </Parts>
            {isBeside && <Parts span={4}><Around name={name} page={known} plan={plan} over={isStill ? "30 days" : undefined} /></Parts>}
          </Sheet>
          {(gauges.length > 0 || plan.code) && <Sheet>
            {gauges.length > 0 && <Runtime span={plan.code ? 8 : 12} page={one} plan={gauges} asked={gauge} onGauge={(next) => step({ gauge: next === gauges[0]?.id ? undefined : next })} />}
            {plan.code && <Written name={name} page={known} span={gauges.length > 0 ? 4 : 12} />}
          </Sheet>}
        </>}
      </ChartGroup>
    );
  };
  return <OneThing of={asked} fn={servicePageFn} asks={{ name }} last={({ last }) => last}>{file}</OneThing>;
}

type View = "overview" | "code";
/** Its name is in the bar: its pages open it, then what it does. */
function Top({ name, one, plan, view, onView, children }: { name: string; one: ServicePage | undefined; plan: Plan; view: View; onView: (view: View) => void; children: ReactNode }) {
  const bar = use(Page);
  const narrow = useNarrow();
  const go = useGo();
  const fault = one?.fault;
  const lost = lostOf(fault);
  const menu = <ThingMenu of={serviceOf(name)} isOpen kind="secondary">{(one?.work ?? "calls") === "calls" && <MenuItem icon="open" onSelect={() => go("/services/routes", { svc: name })}>Its routes</MenuItem>}</ThingMenu>;
  return (
    <Block kind="service" title={name} tone={fault ? "bad" : undefined} tabs={<Tabs label="This service" tabs={[{ value: "overview", label: "Overview" }, { value: "code", label: "Code" }]} value={view} onChange={onView} />}
      // On a phone the first machine says it, or the figure in the red.
      tag={!narrow && (one ? fault && <ServiceTag fault={fault} now={one.now} link={lost ? <Go {...toOf(workerOf(lost.machine))} /> : undefined} /> : plan.tag > 0 && <Hole w={plan.tag} as="tag" />)}
      actions={<>{bar ? <bar.Menu waits={false}>{menu}</bar.Menu> : menu}<ButtonLink icon="logs" render={<Go to="/logs" search={{ svc: name }} />}>Logs</ButtonLink></>}>
      {children}
      <QuietBand />
    </Block>
  );
}

/** How many a minute, over the period. */
function Did({ name, page, height }: { name: string; page: ServicePage | undefined; height: number }) {
  return page ? <Chart quiet title={name} start={page.start} step={page.step} height={height} format={rate} series={[{ id: "work", label: DOES[page.work], tone: 1, values: aMinute(page.series.work, page.step), fill: true }]} /> : <Chart waiting quiet title={name} height={height} />;
}
const ONE: Record<Work, string> = { calls: "requests", jobs: "jobs", events: "events" };
/** Each machine and what it did, on one scale for all of them. `isStill`: none did anything in the period, so each says when it was last seen, over an empty axis. */
function EachMachine({ page, many, isStill }: { page: ServicePage | undefined; many: number; isStill: boolean }) {
  const height = TALL[many as 1 | 2 | 3];
  if (!page) return <Lines label="Its machines">{Array.from({ length: many }, (_, nth) => <Line key={nth} nth={nth} name={<Hole w={112} />} note={<Hole w={72} />} figure={<Hole w={64} />} under={<Chart waiting quiet title={`Machine ${nth + 1}`} height={height} />} />)}</Lines>;
  const { name, work, start, step } = page;
  const does = new Map([[name, work]]);
  if (isStill) return <Lines label="Its machines">{thereOf(page).map((one, nth) => <Line key={one.name} nth={nth} to={pageOf(one, does)} name={<Named kind={kindOf(work)}>{machineOf(one)}</Named>} note={`last seen ${when(one.last)}`} under={<Chart waiting quiet title={machineOf(one)} height={height} />} />)}</Lines>;
  const drawn = thereOf(page).map((one) => ({ one, values: aMinute(one.series, step) }));
  const max = cleanTop(Math.max(0, ...drawn.flatMap(({ values }) => values.map((value) => value ?? 0))));
  return (
    <Lines label="Its machines">
      {drawn.map(({ one, values }, nth) => (
        <Line key={one.name} nth={nth} to={pageOf(one, does)} name={<Named kind={kindOf(work)} bad={one.holds > 0}>{machineOf(one)}</Named>} note={sinceOf(one)} state={one.holds > 0 ? <Tag tone="bad">Silent</Tag> : undefined} figure={<><b>{count(one.did)}</b> {ONE[work]}</>}
          under={<Chart quiet title={machineOf(one)} start={start} step={step} height={height} max={max} format={rate} series={[{ id: "work", label: DOES[work], tone: 1, values, fill: true }]} />} />
      ))}
    </Lines>
  );
}
const sinceOf = ({ holds, stopped, last, since }: Worked) => (stopped ? `stopped ${when(last)}` : `since ${when(holds ? last : since)}`);

const TONES = [1, 2, 5, 6, 7, 8] as const;
/** What its machines say about themselves, each by the highest of them. What none of them says has no place. */
function gaugesOf({ name, lines, climbs, lags, start, step }: ServicePage): Figure[] {
  return CHARTS.flatMap((id) => {
    const [most] = lines[id].toSorted((a, b) => (b.now ?? 0) - (a.now ?? 0));
    if (!most) return [];
    const { title, format } = GAUGES[id];
    const wrong = id === "loop" && lags ? "Late" : id === "heap" && climbs ? "Only climbs" : undefined;
    return [{ id, label: title, value: format(most.now ?? 0), note: wrong ?? (lines[id].length > 1 ? machineOf({ service: name, name: most.name }) : undefined), trend: most.values, at: readAt(start, step, most.values, format) }];
  });
}
const Cards = ({ page, plan }: { page: ServicePage | undefined; plan: Plan["gauges"] }) => (page ? <Figures label="Its machines" figures={gaugesOf(page).slice(0, CARDS)} /> : <Figures label="Its machines" waiting figures={plan} />);

/** All that they say, one at a time, each machine with its line. */
function Runtime({ span, page, plan, asked, onGauge }: { span: 8 | 12; page: ServicePage | undefined; plan: Plan["gauges"]; asked: Gauge | undefined; onGauge: (id: Gauge) => void }) {
  const { id, lines } = plan.find((one) => one.id === asked) ?? plan[0]!;
  const { title, format } = GAUGES[id];
  const common = { title, height: 240, names: true };
  // A machine whose name is not here yet has its place in the legend.
  const drawn = page?.lines[id].map(({ name, values }, nth) => ({ id: name, label: machineOf({ service: page.name, name }), tone: TONES[nth]!, values, fill: nth === 0 })) ?? Array.from({ length: lines }, (_, nth) => ({ id: String(nth), label: "\u2007".repeat(8), tone: TONES[nth]!, values: [] }));
  return <Block span={span} kind="chart" title={title} tabs={<Tabs label="Said by its machines" tabs={plan.map(({ id, label }) => ({ value: id, label }))} value={id} onChange={onGauge} />}>{page ? <Chart key={id} {...common} start={page.start} step={page.step} format={format} series={drawn} /> : <Chart waiting {...common} series={drawn} />}</Block>;
}

type Part = { id: string; name: ReactNode; /** From 0 to 1, of the first of them. */ part: number; says: string; to: Address };
const part = columnsOf<Part>();
const PARTS: Columns<Part> = [
  part.accessor("name", { header: "", enableSorting: false, cell: (cell) => cell.getValue(), meta: { width: "minmax(120px, 1fr)", waits: "call" } }),
  part.accessor("part", { header: "", enableSorting: false, cell: ({ row: { original: { part, says } } }) => <Compared share={part}>{says}</Compared>, meta: { /** With little room its squares go, and the name keeps where it begins and where it ends. */ width: "clamp(90px, calc(100% - 232px), 148px)", waits: "compared" } }),
];
/** Where its time goes, against the first of them. */
function PartsOf({ label, rows }: { label: string; rows: Part[] | undefined }) {
  const go = useGo();
  return <Table label={label} fit bare columns={PARTS} rows={rows} rowId={({ id }) => id} onOpen={(id) => { const { to, search } = rows!.find((one) => one.id === id)!.to; go(to, search); }} empty="" />;
}

/** One unit, so that every bar has the same room: 12.4 s, 19 min, 5.8 h. */
const spent = (ms: number) => (ms < 59_950 ? length(ms) : ms < 3_570_000 ? `${Math.round(ms / 60_000)} min` : `${figure(ms / 3_600_000)} h`);
type Wait = ServicePage["waits"][number];
const toWait = ({ kind, id }: Wait): Address => (kind === "provider" ? toOf(providerOf(id)) : kind === "cache" ? toOf({ is: "dashboard", id: "cache" }) : { to: "/services/database" });
/** `over`: how far back it was looked for, when the period has nothing. */
function Around({ name, page, plan, over }: { name: string; page: ServicePage | undefined; plan: Plan; over: string | undefined }) {
  const { busy, waits, releases } = page ?? {};
  const room = Math.max(2, BESIDE - (busy?.length ?? 0) - (waits?.length ?? 0));
  return (
    <>
      {plan.busy && <Block kind="clock" title="Busy with" meta={over}><PartsOf label="Busy with" rows={busy?.map(({ entry, job, took }) => ({ id: entry, name: <Name of={askerOf({ entry, job })} plain bare />, part: took / (busy[0]!.took || 1), says: spent(took), to: toOf(askerOf({ entry, job })) }))} /></Block>}
      {plan.waits && <Block kind="provider" title="Waits for" meta={over}><PartsOf label="Waits for" rows={waits?.map((one) => ({ id: `${one.kind} ${one.id}`, name: <Read as={one.kind === "provider" && one.name === one.id ? "address" : "text"}>{one.name}</Read>, part: one.took / (waits[0]!.took || 1), says: spent(one.took), to: toWait(one) }))} /></Block>}
      {plan.releases && (
        <Block kind="release" title="Releases" actions={<ButtonLink kind="quiet" render={<Go to="/services/releases" search={{ svc: name }} />}>All</ButtonLink>}>
          <Lines label="Releases of a service" waiting={page === undefined}>
            {releases?.shown.slice(0, room).map((one, nth) => <Line key={one.version} nth={nth} to={releaseOf(one.version)} name={one.title || <Read as="release">{one.version}</Read>} state={(one.broke > 0 || one.unsure?.why === "early") && <VerdictTag of={one} />} figure={when(one.at)} />)}
          </Lines>
        </Block>
      )}
    </>
  );
}
/** What its own functions take, without what they wait for. */
function Written({ name, page, span }: { name: string; page: ServicePage | undefined; span: 4 | 12 }) {
  const code = (fn?: string): Address => ({ ...toOf(serviceOf(name)), search: { view: "code", fn } });
  const top = page?.code[0]?.share || 1;
  return <Block span={span} kind="file" title="Its own code" actions={<ButtonLink kind="quiet" render={<Go {...code()} />}>All</ButtonLink>}><PartsOf label="Its own code" rows={page?.code.map(({ name: fn, share: part }) => ({ id: fn, name: <Ident>{fn}</Ident>, part: part / top, says: share(part, "short"), to: code(fn) }))} /></Block>;
}
