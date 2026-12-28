import { shortRelease } from "../../../server/lib/short-release.ts";
import type { ProviderPage } from "@server/api/providers.ts";
import { providerPageFn } from "@web/fns/providers.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useOpen, useZoom } from "@web/lib/go.tsx";
import { pace } from "@web/lib/rate.ts";
import { at as when, count, length, rate, share, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Read, Answer, Block, ButtonLink, Chart, ChartGroup, Code, columnsOf, copyText, Empty, Figures, Hole, Ident, MenuItem, Name, ObjectHeader, Pairs, Sheet, State, Table, Tabs, ThingMenu, usePlan, type ChartSeries, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Brought, namesOf, type Did } from "./brought.tsx";
import { arrow, newAt, toCome } from "./plan.ts";
import { Asked, isRefused, providerOf, TroubleTag, WaitingFor } from "./provider.tsx";
import { Lines, linesOf } from "./route.tsx";
import { askerOf, wholeOf } from "./statement.tsx";
import { PageName } from "../shell/bar.tsx";
import type { ProviderSearch } from "./search.ts";

type Shown = NonNullable<ProviderSearch["about"]>;
const CALLS = { asked: "latest", failed: "failed", p95: "slow" } as const;
const LISTED: Record<Shown, string> = { asked: "Latest calls", failed: "Failed calls", p95: "Slowest calls" };
const DRAWN: Record<Shown, string> = { asked: "Calls a minute", failed: "Failed", p95: "Time of a call" };

/** What stands on the page of a provider, for the next time it waits. `last` and `release`: the names of their lines. `place`: how many lines of code are shown of the call. */
type Plan = { figures: FigureToCome[]; tag: boolean; host: boolean; isFailing: boolean; held: boolean; last: string[]; release: string[]; place: number };
const FIRST: Plan = {
  figures: [{ id: "asked", label: "Calls a minute", trend: true }, { id: "failed", label: "Failed", trend: true }, { id: "p95", label: "p95", trend: true }],
  tag: false, host: true, isFailing: false, held: false, last: [], release: [], place: 0,
};

/** One provider: how it goes, what waits for it, what it answers, and its calls. Its address is known at once, the rest comes with its file. */
export function ProviderRead({ host, isChosen, at: { about = "asked", show }, step }: { /** Left out while the list is on its way. */ host: string | undefined; /** Somebody asked for it: its name is in the bar. */ isChosen: boolean; at: ProviderSearch; step: (patch: ProviderSearch) => void }) {
  const { from, to, custom } = useScope();
  const zoom = useZoom();
  const asked = useScoped(providerPageFn, { host: host ?? "", calls: CALLS[about] }, { moves: ["calls"], enabled: host !== undefined });
  const plan = usePlan("provider", asked.data && planOf(asked.data, [from, to]), FIRST);
  const file = (one?: ProviderPage) => {
    const release = one?.trouble && releaseOf(one);
    const events = one?.releases.map(({ at, version }) => ({ at, label: shortRelease(version), ...(release && one.change?.failing && release.version === version && { tone: "bad" as const }) }));
    const common = { label: "This provider", value: about, onChange: (next: string) => step({ about: next === "asked" ? undefined : (next as ProviderSearch["about"]), show: undefined }) };
    return (
      <ChartGroup key={host} period={[from, to]} events={events} now={custom ? undefined : to} onZoom={zoom}>
        <ObjectHeader kind="provider" tone={one?.trouble ? "bad" : undefined} name={one?.name} tag={one ? <TroubleTag trouble={one.trouble} /> : plan.tag && <Hole w={128} as="tag" />} menu={host && <More host={host} one={one} />} actions={<Held one={one} waits={plan.held} />}
          facts={one ? <Figures {...common} figures={figuresOf(one, [from, to])} /> : <Figures {...common} waiting figures={plan.figures} />}>{one ? <>{one.name !== one.host && one.host}{one.place && !one.place.source && <> in <Ident>{placeOf(one.place)}</Ident></>}</> : plan.host && <Hole w={120} />}</ObjectHeader>
        <Sheet>
          <Block kind="chart" title={DRAWN[about]}><Plot one={one} about={about} isFailing={plan.isFailing} /></Block>
          <About one={one} plan={plan} />
          <Block kind="provider" title="Calls" tabs={<Tabs label="Calls" waiting={!one} value={show ?? "calls"} onChange={(next) => step({ show: next === "calls" ? undefined : next })} tabs={[{ value: "calls", label: LISTED[about] }, { value: "kinds", label: "By kind", count: one?.kinds.length }, { value: "callers", label: "Called by", count: one?.callers.length }]} />}>
            {show === "kinds" ? <Kinds one={one} /> : show === "callers" ? <Callers one={one} /> : <Calls one={one} about={about} />}
          </Block>
        </Sheet>
      </ChartGroup>
    );
  };
  return <Answer of={asked} waiting={file()}>{(one) => <>{isChosen && <PageName>{one.name}</PageName>}{file(one)}</>}</Answer>;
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
  figures: toCome(figuresOf(one, period)), tag: one.trouble !== null, host: one.name !== one.host || one.place?.source === null, isFailing: isRefused(one.series.refused), held: one.waiting.length > 0,
  last: lastOf(one)?.map(([name]) => name) ?? [], release: namesOf(releaseOf(one)), place: one.place?.source ? linesOf(one.place.source, true) : 0,
});

function Plot({ one, about, isFailing }: { one: ProviderPage | undefined; about: Shown; isFailing: boolean }) {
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
function Calls({ one, about }: { one: ProviderPage | undefined; about: Shown }) {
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
  caller.accessor("perMinute", { header: "A minute", enableSorting: false, cell: (cell) => rate(cell.getValue()), meta: { width: "88px", align: "end" } }),
];
function Callers({ one }: { one: ProviderPage | undefined }) {
  const open = useOpen();
  return <Table label="Called by" fit columns={CALLERS} rows={one?.callers} rowId={({ entry }) => entry} onOpen={(entry) => open(askerOf(one!.callers.find((each) => each.entry === entry)!))} empty={<Empty>Nobody known</Empty>} />;
}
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

/** Where the app calls it. Without its lines of code to show, it is a word of the header. */
const placeOf = ({ path, line }: NonNullable<ProviderPage["place"]>) => `${path.split("/").at(-1)}:${line}`;

/** What there is to know of it besides its calls, two by two. One that is left alone has the whole line. What it answers is always known, so it stands first and does not move for the others. */
function About({ one, plan }: { one: ProviderPage | undefined; plan: Plan }) {
  const last = one && lastOf(one);
  const { place } = one ?? {};
  const isThere = { answers: true, held: plan.held, last: plan.last.length > 0, release: plan.release.length > 0 };
  const all = Object.entries(isThere).flatMap(([id, is]) => (is ? [id] : []));
  const spanOf = (id: keyof typeof isThere) => (all.length % 2 && all.at(-1) === id ? 12 : 6);
  return (
    <>
      <Block span={spanOf("answers")} kind="message" title="Answers"><Table label="Answers by status" fit columns={CODES} rows={one?.codes} rowId={({ status }) => String(status)} empty="" /></Block>
      {isThere.held && <WaitingFor span={spanOf("held")} name={one?.name} queues={one?.waiting} />}
      {isThere.last && <Block span={spanOf("last")} kind="message" title="Last answer" actions={one?.last && <ButtonLink render={<Go {...toOf({ is: "trace", id: one.last.trace })} />}>Open trace</ButtonLink>}>{last ? <Pairs rows={last} /> : <Pairs waiting={plan.last} />}</Block>}
      <Brought span={spanOf("release")} of={one && releaseOf(one)} waiting={plan.release} />
      {one ? place?.source && <Block kind="service" title={<Ident>{placeOf(place)}</Ident>} meta={place.name}><Lines source={place.source} short /></Block>
        : plan.place > 0 && <Block kind="service" title={<Hole w={132} />}><Code lang="ts" waiting={plan.place} /></Block>}
    </>
  );
}
