import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import type { ServicePage } from "@server/api/services.ts";
import { servicePageFn } from "@web/fns/services.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo, useZoom } from "@web/lib/go.tsx";
import { pace } from "@web/lib/rate.ts";
import { at as when, count, length, rate, share } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { type Address, toOf } from "@web/lib/subject.ts";
import { typed } from "@web/lib/words.ts";
import { Answer, Beats, Block, ButtonLink, Chart, ChartGroup, columnsOf, Compared, Figures, Hole, Ident, type Kind, Line, Lines, Name, Named, ObjectHeader, Read, Split, Table, Tabs, ThingMenu, usePlan, type ChartEvent, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { CodeOf } from "../services/code.tsx";
import { toCome } from "../services/plan.ts";
import { providerOf } from "../services/provider.tsx";
import { releaseOf, VerdictTag } from "../services/release.tsx";
import { cpuOf, DOES, lostOf, machineOf, Machines, type Said, saidOf, serviceOf, ServiceTag, sizeOf, tagWide, workerOf } from "../services/service.tsx";
import { askerOf } from "../services/statement.tsx";
import { PageName } from "../shell/bar.tsx";

const CHARTS = ["cpu", "memory", "loop", "heap", "connections", "busy"] as const;
const search = z.object({ view: z.enum(["code"]).optional().catch(undefined), by: z.enum(["function"]).optional().catch(undefined), fn: z.string().optional().catch(undefined), q: typed, gauge: z.enum(CHARTS).optional().catch(undefined) });
export const Route = createFileRoute("/_app/services/list/$name")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: OneService });

function OneService() {
  const { name } = Route.useParams();
  return <><PageName>{name}</PageName><Service key={name} name={name} /></>;
}

/** More machines than this are rows, not lanes. */
const LANES = 6;
type Gauge = (typeof CHARTS)[number];
const GAUGES: Record<Gauge, { title: string; format: (value: number) => string }> = {
  cpu: { title: "CPU", format: cpuOf }, memory: { title: "Memory", format: sizeOf }, loop: { title: "Event loop", format: length },
  heap: { title: "Heap", format: sizeOf }, connections: { title: "Connections", format: (n) => count(n) }, busy: { title: "Event loop busy", format: cpuOf },
};
/** What stands on the page of a service, for the next time it waits. */
type Plan = { tag: number; version: boolean; routes: boolean; lost: boolean; figures: FigureToCome[]; lanes: number; machines: Said | null; gauges: (FigureToCome & { id: Gauge; /** How many machines say it. */ lines: number })[]; busy: boolean; waits: boolean; code: boolean; releases: boolean };
const FIRST: Plan = {
  tag: 0, version: true, routes: true, lost: false, figures: [{ id: "work", label: "Requests a minute", trend: true }, { id: "failed", label: "Failed", trend: true }, { id: "p95", label: "p95", trend: true }],
  lanes: 2, machines: null, gauges: (["cpu", "memory", "loop", "heap", "connections"] as const).map((id) => ({ id, label: GAUGES[id].title, trend: true, lines: 2 })), busy: true, waits: true, code: false, releases: true,
};
function planOf(page: ServicePage, period: readonly [number, number]): Plan {
  const { work, fault, version, machines, lines, busy, waits, code, releases } = page;
  const many = machines.length > LANES;
  return {
    tag: tagWide(fault), version: version !== "", routes: work === "calls", lost: lostOf(fault) !== null, figures: toCome(figuresOf(page, period)),
    lanes: many ? 0 : machines.length, machines: many ? saidOf(machines, true) : null,
    gauges: toCome(gaugesOf(page)).map((one) => ({ ...one, id: one.id as Gauge, lines: lines[one.id as Gauge].length })),
    busy: busy.length > 0, waits: waits.length > 0, code: code.length > 0, releases: releases.shown.length > 0,
  };
}

/** What a curve says under the cursor. */
const readAt = (start: number, step: number, values: readonly (number | null)[], say: (value: number) => string) => (time: number) => { const value = values[Math.floor((time - start) / step)]; return value === null || value === undefined ? null : { value: say(value) }; };

function figuresOf(page: ServicePage, period: readonly [number, number]): Figure[] {
  const { work, previous, series, start, step } = page;
  const read = (values: readonly (number | null)[], say: (value: number) => string) => readAt(start, step, values, say);
  return [
    { id: "work", ...pace(DOES[work], page.perMinute, period, previous?.perMinute), trend: series.work, at: read(series.work, (n) => rate(n / (step / 60_000))) },
    ...(work === "events" ? [] : [
      { id: "failed", label: "Failed", value: share(page.failed), note: previous ? `was ${share(previous.failed)}` : undefined, tone: page.failing ? "bad" as const : undefined, trend: series.failed, at: read(series.failed, count) },
      { id: "p95", label: "p95", value: length(page.p95 ?? 0), note: previous ? `was ${length(previous.p95)}` : undefined, trend: series.p95, at: read(series.p95, length) },
    ]),
  ];
}

function Service({ name }: { name: string }) {
  const { at: { view, by, fn, q, gauge }, step, set } = useAddress(Route);
  const asked = useScoped(servicePageFn, { name });
  const { from, to, custom } = useScope();
  const zoom = useZoom();
  const plan = usePlan("service", asked.data && planOf(asked.data, [from, to]), FIRST);
  const file = (page?: ServicePage) => {
    const fault = page?.fault ?? null;
    const lost = lostOf(fault);
    const events: ChartEvent[] = [...(page?.releases.inPeriod.map(({ at, version }) => ({ at, label: shortRelease(version) })) ?? []), ...(lost && lost.since >= from ? [{ at: lost.since, label: `${lost.machine} stops`, tone: "bad" as const }] : [])];
    const isAlone = !plan.lanes && !plan.machines && !plan.gauges.length;
    return (
      <ChartGroup period={[from, to]} events={events} now={custom ? undefined : to} onZoom={zoom}>
        <ObjectHeader kind="service" tone={fault ? "bad" : undefined} name={name} tag={page ? fault && <ServiceTag fault={fault} now={page.now} /> : plan.tag > 0 && <Hole w={plan.tag} as="tag" />} menu={<ThingMenu of={serviceOf(name)} isOpen kind="secondary" />} actions={<>
          <ButtonLink render={<Go to="/logs" search={{ svc: name }} />}>Logs</ButtonLink>
          {plan.routes && <ButtonLink render={<Go to="/services/routes" search={{ svc: name }} />}>Routes</ButtonLink>}
          {plan.lost && (lost ? <ButtonLink kind="primary" render={<Go {...toOf(workerOf(lost.machine))} />}>{`Open ${lost.machine}`}</ButtonLink> : <Hole w={112} as="control" />)}
        </>}
          facts={page ? <Figures label="This service" figures={figuresOf(page, [from, to])} /> : <Figures label="This service" waiting figures={plan.figures} />}
          tabs={<Tabs label="This service" tabs={[{ value: "overview", label: "Overview" }, { value: "code", label: "Code" }]} value={view ?? "overview"} onChange={(next) => step({ view: next === "code" ? "code" : undefined, by: undefined, fn: undefined, q: undefined })} />}>{page ? page.version && <Ident as="release">{page.version}</Ident> : plan.version && <Hole w={64} />}</ObjectHeader>
        {view === "code" ? <CodeOf name={name} by={by} fn={fn} q={q} step={step} set={set} /> : <Split label="Around this service" rail={plan.busy || plan.waits || plan.code || plan.releases ? <Around name={name} page={page} plan={plan} /> : null}>
            {plan.lanes > 0 && <Block kind="worker" title="Machines">{page ? <Life page={page} /> : <Beats waiting={plan.lanes} from={from} to={to} now />}</Block>}
            {plan.machines && <Machines machines={page?.machines} does={new Map(page && [[name, page.work]])} said={plan.machines} />}
            {isAlone && <Block kind="chart" title={page ? DOES[page.work] : plan.figures[0]?.label.replace(" a minute", "") ?? DOES.events}><Did page={page} /></Block>}
            <Runtime page={page} plan={plan.gauges} asked={gauge} onGauge={(next) => step({ gauge: next === plan.gauges[0]?.id ? undefined : next })} />
          </Split>}
      </ChartGroup>
    );
  };
  return <Answer of={asked} waiting={file()}>{file}</Answer>;
}

function Life({ page: { machines, work, now } }: { page: ServicePage }) {
  const { from } = useScope();
  return <Beats from={from} to={now} now rows={machines.map((one) => ({ name: machineOf(one), kind: work === "jobs" ? "worker" as const : "service" as const, beats: one.beats, bad: one.holds > 0, note: one.holds ? `since ${when(one.last)}` : one.stopped ? `stopped ${when(one.last)}` : `${rate(one.perMinute)}/min` }))} />;
}
/** A service that says nothing of its machines: what it sent is all there is to draw. */
function Did({ page }: { page: ServicePage | undefined }) {
  const series = [{ id: "work", label: "", tone: 1 as const, values: page?.series.work ?? [] }];
  return page ? <Chart title={DOES[page.work]} kind="count" start={page.start} step={page.step} height={240} series={series} /> : <Chart waiting title="Events" kind="count" height={240} series={series} />;
}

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
function Runtime({ page, plan, asked, onGauge }: { page: ServicePage | undefined; plan: Plan["gauges"]; asked: Gauge | undefined; onGauge: (id: Gauge) => void }) {
  const [first] = plan;
  if (!first) return null;
  const { id, lines } = plan.find((one) => one.id === asked) ?? first;
  const { title, format } = GAUGES[id];
  const common = { title, height: 220, names: true };
  // A machine whose name is not here yet has its place in the legend.
  const drawn = page?.lines[id].map(({ name, values }, nth) => ({ id: name, label: machineOf({ service: page.name, name }), tone: TONES[nth]!, values, fill: nth === 0 })) ?? Array.from({ length: lines }, (_, nth) => ({ id: String(nth), label: "\u2007".repeat(8), tone: TONES[nth]!, values: [] }));
  return (
    <>
      {plan.length > 1 && (page ? <Figures label="Its machines" figures={gaugesOf(page)} value={id} onChange={(next) => onGauge(next as Gauge)} /> : <Figures label="Its machines" waiting figures={plan} value={id} />)}
      <Block kind="chart" title={title}>{page ? <Chart key={id} {...common} start={page.start} step={page.step} format={format} series={drawn} /> : <Chart waiting {...common} series={drawn} />}</Block>
    </>
  );
}

type Part = { id: string; name: string; kind?: Kind; share: number; to: Address };
const part = columnsOf<Part>();
const partsFor = (top: number, coded: boolean): Columns<Part> => [
  part.accessor("name", { header: "", enableSorting: false, cell: ({ row: { original: { name, kind } } }) => (kind ? <Named kind={kind}>{name}</Named> : coded ? <Ident>{name}</Ident> : <Name of={askerOf({ entry: name, job: !name.includes(" ") })} plain bare />), meta: { width: "minmax(120px, 1fr)", waits: coded ? "name" : "call" } }),
  part.accessor("share", { header: "", enableSorting: false, cell: (cell) => <Compared share={cell.getValue() / (top || 1)}>{share(cell.getValue(), "short")}</Compared>, meta: { width: "140px", waits: "compared" } }),
];
/** Where its time goes: every share is of the time of its calls. */
function Parts({ label, rows, coded = false }: { label: string; rows: Part[] | undefined; /** Names of functions. */ coded?: boolean }) {
  const go = useGo();
  return <Table label={label} fit bare columns={partsFor(Math.max(0, ...(rows ?? []).map(({ share }) => share)), coded)} rows={rows} rowId={({ id }) => id} onOpen={(id) => { const { to, search } = rows!.find((one) => one.id === id)!.to; go(to, search); }} empty="" />;
}

function Around({ name, page, plan }: { name: string; page: ServicePage | undefined; plan: Plan }) {
  const code = (fn?: string): Address => ({ ...toOf(serviceOf(name)), search: { view: "code", fn } });
  const waits = page?.waits.map(({ kind, id, name, share }): Part => ({ id: `${kind} ${id}`, name, kind, share, to: kind === "provider" ? toOf(providerOf(id)) : kind === "cache" ? toOf({ is: "dashboard", id: "cache" }) : { to: "/services/database" } }));
  return (
    <>
      {plan.busy && <Block kind="clock" title="Busy with"><Parts label="Busy with" rows={page?.busy.map(({ entry, job, share }) => ({ id: entry, name: entry, share, to: toOf(askerOf({ entry, job })) }))} /></Block>}
      {plan.waits && <Block kind="provider" title="Waits for"><Parts label="Waits for" rows={waits} /></Block>}
      {plan.code && <Block kind="service" title="Its own code" actions={<ButtonLink render={<Go {...code()} />}>All code</ButtonLink>}><Parts label="Its own code" coded rows={page?.code.map(({ name: fn, share }) => ({ id: fn, name: fn, share, to: code(fn) }))} /></Block>}
      {plan.releases && (
        <Block kind="release" title="Releases" actions={<ButtonLink render={<Go to="/services/releases" search={{ svc: name }} />}>All releases</ButtonLink>}>
          <Lines label="Releases of a service" waiting={page === undefined}>
            {page?.releases.shown.map((one, nth) => <Line key={one.version} nth={nth} to={releaseOf(one.version)} name={one.title || <span><Read as="release" wraps>{one.version}</Read></span>} whole state={(one.broke > 0 || one.unsure?.why === "early") && <VerdictTag of={one} />} figure={when(one.at)} />)}
          </Lines>
        </Block>
      )}
    </>
  );
}
