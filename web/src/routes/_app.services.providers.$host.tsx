import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import type { ProviderPage } from "@server/api/providers.ts";
import { providerPageFn } from "@web/fns/providers.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useOpen, useZoom } from "@web/lib/go.tsx";
import { pace } from "@web/lib/rate.ts";
import { at as when, count, length, rate, share, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Read, Answer, Block, ButtonLink, Chart, ChartGroup, Code, columnsOf, copyText, Empty, Figures, Hole, Ident, MenuItem, Name, ObjectHeader, Pairs, Split, State, Table, Tabs, ThingMenu, usePlan, type ChartSeries, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Brought, namesOf, type Did } from "../services/brought.tsx";
import { arrow, newAt, toCome } from "../services/plan.ts";
import { Asked, isRefused, providerOf, TroubleTag, WaitingFor } from "../services/provider.tsx";
import { Lines, linesOf } from "../services/route.tsx";
import { askerOf, wholeOf } from "../services/statement.tsx";
import { PageName } from "../shell/bar.tsx";

const ABOUT = ["asked", "failed", "p95"] as const;
type About = (typeof ABOUT)[number];
const search = z.object({ about: z.enum(ABOUT).optional().catch(undefined), show: z.enum(["kinds"]).optional().catch(undefined) });
export const Route = createFileRoute("/_app/services/providers/$host")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, component: OneProvider });

const CALLS = { asked: "latest", failed: "failed", p95: "slow" } as const;
const LISTED: Record<About, string> = { asked: "Latest calls", failed: "Failed calls", p95: "Slowest calls" };
const DRAWN: Record<About, string> = { asked: "Calls a minute", failed: "Failed", p95: "Time of a call" };

/** What stands on the page of a provider, for the next time it waits. `last` and `release`: the names of their lines. `place`: the lines of code of the call. */
type Plan = { figures: FigureToCome[]; tag: boolean; host: boolean; isFailing: boolean; held: boolean; last: string[]; release: string[]; callers: boolean; place: number | null };
const FIRST: Plan = {
  figures: [{ id: "asked", label: "Calls a minute", trend: true }, { id: "failed", label: "Failed", trend: true }, { id: "p95", label: "p95", trend: true }],
  tag: false, host: true, isFailing: false, held: false, last: [], release: [], callers: true, place: null,
};

function OneProvider() {
  const { host } = Route.useParams();
  const { at: { about = "asked", show }, step } = useAddress(Route);
  const { from, to, live } = useScope();
  const zoom = useZoom();
  const asked = useScoped(providerPageFn, { host, calls: CALLS[about] }, { moves: ["calls"] });
  const plan = usePlan("provider", asked.data && planOf(asked.data, [from, to]), FIRST);
  const file = (one?: ProviderPage) => {
    const release = one?.trouble && releaseOf(one);
    const events = one?.releases.map(({ at, version }) => ({ at, label: shortRelease(version), ...(release && one.change?.failing && release.version === version && { tone: "bad" as const }) }));
    const common = { label: "This provider", value: about, onChange: (next: string) => step({ about: next === "asked" ? undefined : (next as About), show: undefined }) };
    return (
      <ChartGroup key={host} period={[from, to]} events={events} now={live ? to : undefined} onZoom={zoom}>
        <ObjectHeader kind="provider" tone={one?.trouble ? "bad" : undefined} name={one?.name} tag={one ? <TroubleTag trouble={one.trouble} /> : plan.tag && <Hole w={128} as="tag" />} menu={<More host={host} one={one} />} actions={<Held one={one} waits={plan.held} />}>{one ? one.name !== one.host && one.host : plan.host && <Hole w={120} />}</ObjectHeader>
        {one ? <Figures {...common} figures={figuresOf(one, [from, to])} /> : <Figures {...common} waiting figures={plan.figures} />}
        <Split label="Around this provider" rail={<Beside one={one} plan={plan} />}>
          <Block kind="chart" title={DRAWN[about]}><Plot one={one} about={about} isFailing={plan.isFailing} /></Block>
          <Block kind="provider" title="Calls" tabs={<Tabs label="Calls" waiting={!one} value={show ?? "calls"} onChange={(next) => step({ show: next === "kinds" ? next : undefined })} tabs={[{ value: "calls", label: LISTED[about] }, { value: "kinds", label: "By kind", count: one?.kinds.length }]} />}>
            {show === "kinds" ? <Kinds one={one} /> : <Calls one={one} about={about} />}
          </Block>
        </Split>
      </ChartGroup>
    );
  };
  return <Answer of={asked} waiting={file()}>{(one) => <><PageName>{one.name}</PageName>{file(one)}</>}</Answer>;
}

function figuresOf(one: ProviderPage, period: readonly [number, number]): Figure[] {
  const { series, start, trouble, previous } = one;
  const read = <T,>(values: readonly (T | null)[], say: (value: T) => string) => (time: number) => { const value = values[Math.floor((time - start) / one.step)]; return value === null || value === undefined ? null : { value: say(value) }; };
  return [
    { id: "asked", ...pace("Calls", one.perMinute, period, previous?.perMinute), ...(one.since && { note: newAt(one.since) }), trend: series.asked.slice(0, -1), at: read(series.asked, rate) },
    { id: "failed", label: "Failed", value: one.failed ? share(one.failed / one.calls) : "0", note: trouble?.why ?? (one.failed ? times(one.failed, "call") : undefined), tone: trouble ? "bad" : undefined, trend: series.share, at: read(series.share, share) },
    { id: "p95", label: "p95", value: length(one.p95), note: previous ? `was ${length(previous.p95)}` : undefined, trend: series.p95, at: read(series.p95, length) },
  ];
}
const planOf = (one: ProviderPage, period: readonly [number, number]): Plan => ({
  figures: toCome(figuresOf(one, period)), tag: one.trouble !== null, host: one.name !== one.host, isFailing: isRefused(one.series.refused), held: one.waiting.length > 0,
  last: lastOf(one)?.map(([name]) => name) ?? [], release: namesOf(releaseOf(one)), callers: one.callers.length > 0, place: one.place && (one.place.source ? linesOf(one.place.source, true) : 0),
});

function Plot({ one, about, isFailing }: { one: ProviderPage | undefined; about: About; isFailing: boolean }) {
  if (about === "asked") return <Asked of={one && { ...one, ...one.series }} isFailing={isFailing} height={220} />;
  const { series, start = 0, step = 60_000, trouble } = one ?? {};
  const drawn: { title: string; kind: "line" | "steps"; max?: number; format: (value: number) => string; series: ChartSeries[] } = {
    failed: { title: "Share of the calls that failed", kind: "steps" as const, max: series && wholeOf(series.share), format: share, series: [{ id: "failed", label: "Failed", tone: trouble ? ("bad" as const) : (1 as const), values: series?.share ?? [], whole: one && one.failed / one.calls, fill: true }] },
    p95: { title: "Time of one call", kind: "line" as const, format: length, series: [{ id: "p95", label: "p95", tone: 1 as const, values: series?.p95 ?? [], whole: one?.p95, fill: true }, { id: "usual", label: "Half of them", tone: 2 as const, values: series?.usual ?? [], whole: one?.usual }] },
  }[about];
  return one ? <Chart {...drawn} start={start} step={step} height={220} names /> : <Chart waiting title={drawn.title} kind={drawn.kind} series={drawn.series} height={220} names />;
}

const CallName = ({ of: { method, call: name } }: { of: { method: string; call: string } }) => <Ident lead={name.startsWith("/") ? method : undefined}>{name || "Unnamed"}</Ident>;
/** No status: the call never got an answer. */
const answerOf = (status: number, failed: boolean) => (status ? <Read as="status">{String(status)}</Read> : failed ? "None" : "");

type Call = ProviderPage["list"][number];
const call = columnsOf<Call>();
const callsOf = (narrow: boolean): Columns<Call> => [
  call.accessor("at", { header: "At", enableSorting: false, cell: (cell) => when(cell.getValue(), narrow ? "short" : "full"), meta: { width: "132px", phone: "72px", waits: "word" } }),
  call.accessor("call", { header: "Call", enableSorting: false, cell: ({ row }) => <CallName of={row.original} />, meta: { width: "minmax(180px, 1.5fr)", waits: "call" } }),
  call.accessor("entry", { header: "From", enableSorting: false, cell: ({ row: { original } }) => original.entry && <Name of={askerOf(original)} plain bare />, meta: { width: "minmax(170px, 1fr)", phone: false, waits: "call" } }),
  call.accessor("status", { header: "Answer", enableSorting: false, cell: ({ row: { original } }) => (original.failed ? <State tone="bad">{answerOf(original.status, true)}</State> : answerOf(original.status, false)), meta: { width: "72px", align: "end" } }),
  call.accessor("took", { header: "Took", enableSorting: false, cell: (cell) => length(cell.getValue()), meta: { width: "88px", align: "end", phone: false } }),
];
function Calls({ one, about }: { one: ProviderPage | undefined; about: About }) {
  const open = useOpen();
  const narrow = useNarrow();
  return <Table label={LISTED[about]} fit columns={callsOf(narrow)} rows={one?.listed === CALLS[about] ? one.list : undefined} rowId={({ trace, at, took }) => `${trace} ${at} ${took}`} onOpen={(id) => open({ is: "trace", id: id.split(" ")[0]! })} empty={<Empty>No call failed</Empty>} />;
}

type Kind = ProviderPage["kinds"][number];
const kind = columnsOf<Kind>();
const KIND: Columns<Kind> = [
  kind.accessor("call", { header: "Call", cell: ({ row }) => <CallName of={row.original} />, meta: { width: "minmax(180px, 1fr)", waits: "call" } }),
  kind.accessor("perMinute", { header: "Calls/min", cell: (cell) => rate(cell.getValue()), meta: { width: "104px", align: "end", phone: false } }),
  kind.accessor("failed", { header: "Failed", cell: (cell) => (cell.getValue() ? share(cell.getValue()) : "0"), meta: { width: "92px", align: "end" } }),
  kind.accessor("p95", { header: "p95", cell: (cell) => length(cell.getValue()), meta: { width: "92px", align: "end", phone: false } }),
];
const Kinds = ({ one }: { one: ProviderPage | undefined }) => <Table label="Kinds of calls" fit columns={KIND} rows={one?.kinds} rowId={({ method, call: name }) => `${method} ${name}`} empty="" />;

/** Its address is known before anything else is. */
function More({ host, one }: { host: string; one: ProviderPage | undefined }) {
  const open = useOpen();
  const last = one?.last;
  return (
    <ThingMenu of={providerOf(host)} isOpen kind="secondary">
      <MenuItem icon="copy" onSelect={() => copyText(host)}>Copy its address</MenuItem>
      {last && <MenuItem icon="open" onSelect={() => open({ is: "trace", id: last.trace })}>Open its last failure</MenuItem>}
    </ThingMenu>
  );
}

function Held({ one, waits }: { one: ProviderPage | undefined; waits: boolean }) {
  const [first] = one?.waiting ?? [];
  if (!one) return waits && <Hole w={148} as="control" />;
  return first && <ButtonLink kind="primary" render={<Go {...toOf({ is: "job", name: first.id })} />}>{`Open the ${count(first.waiting)} waiting`}</ButtonLink>;
}

type Caller = ProviderPage["callers"][number];
const caller = columnsOf<Caller>();
const CALLERS: Columns<Caller> = [
  caller.accessor("entry", { header: "From", enableSorting: false, cell: ({ row: { original } }) => <Name of={askerOf(original)} plain bare />, meta: { width: "minmax(140px, 1fr)", waits: "call" } }),
  caller.accessor("perMinute", { header: "A minute", enableSorting: false, cell: (cell) => rate(cell.getValue()), meta: { width: "86px", align: "end" } }),
];
type Answered = ProviderPage["codes"][number];
const code = columnsOf<Answered>();
const CODES: Columns<Answered> = [
  code.accessor("status", { header: "Answer", enableSorting: false, cell: (cell) => answerOf(cell.getValue(), true), meta: { width: "84px", waits: "word" } }),
  code.accessor("says", { header: "Says", enableSorting: false, cell: ({ row: { original } }) => <Ident>{shortSaid(original)}</Ident>, meta: { width: "minmax(100px, 1fr)", waits: "name" } }),
  code.accessor("n", { header: "Calls", enableSorting: false, cell: (cell) => count(cell.getValue()), meta: { width: "84px", align: "end" } }),
];
/** "HTTP 429 POSTWING_THROTTLED" next to a 429 says the number twice. */
const shortSaid = ({ status, says }: { status: number; says: string }) => says.replace(new RegExp(`^(?:HTTP )?${status || "HTTP"}\\s*`), "");

/** What it said last, while it is in trouble. */
function lastOf({ last, trouble }: ProviderPage) {
  if (!last || !trouble) return null;
  return [
    ["At", when(last.at, "full")] as const,
    ["Answer", answerOf(last.status, true)] as const,
    ...(last.says ? [["Says", <Ident key="says">{shortSaid(last)}</Ident>] as const] : []),
    ["To", <CallName key="to" of={last} />] as const,
    ...(trouble.allowed === null ? [] : [["Allowed", `${count(trouble.allowed)} a minute`] as const]),
  ];
}
/** The release since which it fails, or takes longer. */
function releaseOf({ change }: ProviderPage): Did | null {
  if (!change || !(change.failing || change.slower)) return null;
  const { before, after } = change;
  return {
    version: change.version,
    did: [
      ["Live since", when(change.at)],
      ...(change.failing ? [["Failed", arrow(share(before.failed / before.calls), share(after.failed / after.calls))] as const] : []),
      ...(change.slower ? [["p95", arrow(length(before.p95), length(after.p95))] as const] : []),
    ],
  };
}

function Beside({ one, plan }: { one: ProviderPage | undefined; plan: Plan }) {
  const open = useOpen();
  const last = one && lastOf(one);
  const { place } = one ?? {};
  return (
    <>
      {plan.held && <WaitingFor name={one?.name} queues={one?.waiting} />}
      {plan.last.length > 0 && <Block kind="message" title="Last answer" actions={one?.last && <ButtonLink kind="quiet" render={<Go {...toOf({ is: "trace", id: one.last.trace })} />}>Open trace</ButtonLink>}>{last ? <Pairs rows={last} /> : <Pairs waiting={plan.last} />}</Block>}
      <Brought of={one && releaseOf(one)} waiting={plan.release} />
      <Block kind="message" title="Answers"><Table label="Answers by status" fit columns={CODES} rows={one?.codes} rowId={({ status }) => String(status)} empty="" /></Block>
      {plan.callers && <Block kind="traces" title="Called by"><Table label="Called by" fit bare columns={CALLERS} rows={one?.callers} rowId={({ entry }) => entry} onOpen={(entry) => open(askerOf(one!.callers.find((each) => each.entry === entry)!))} empty="" /></Block>}
      {one ? place && <Block kind="service" title={<Ident>{`${place.path.split("/").at(-1)}:${place.line}`}</Ident>} meta={place.name}>{place.source && <Lines source={place.source} short />}</Block>
        : plan.place !== null && <Block kind="service" title={<Hole w={132} />}>{plan.place > 0 && <Code lang="ts" waiting={plan.place} />}</Block>}
    </>
  );
}
