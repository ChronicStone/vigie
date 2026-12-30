import type { ProviderPage } from "@server/api/providers.ts";
import { providerPageFn } from "@web/fns/providers.ts";
import { useScoped } from "@web/lib/api.ts";
import { lengthsIn, narrowed } from "@web/lib/bars.ts";
import { Go, useOpen, useZoom } from "@web/lib/go.tsx";
import { at as when, count, length, share } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Read, Block, ButtonLink, Chart, ChartGroup, Code, columnsOf, copyText, Empty, Hole, Ident, Line, Lines as Listed, Measure, MenuItem, Meter, Name, ObjectHeader, Pairs, Parts, Sheet, State, Table, Tabs, ThingMenu, usePlan, type Columns } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Brought, namesOf, type Did } from "./brought.tsx";
import { arrow } from "./plan.ts";
import { CalledBy, providerOf, TroubleTag, WaitingFor } from "./provider.tsx";
import { Lines, linesOf } from "./lines.tsx";
import { askerOf } from "./said.ts";
import { PageName } from "../shell/bar.tsx";
import { OneThing } from "../shell/one-thing.tsx";
import type { ProviderSearch } from "./search.ts";

type List = "slow" | "latest" | "failed";
const LISTED: Record<List, string> = { slow: "Slowest", latest: "Latest", failed: "Failed" };
/** Wide enough to be read one by one: 25 for a day, 29 for a week. */
const BARS = 32;

/** What stands on the page of a provider, for the next time it waits. `last` and `release`: the names of their lines. `place`: how many lines of code are shown of the call. */
type Plan = { tag: boolean; host: boolean; failed: boolean; held: boolean; answers: number; last: string[]; release: string[]; place: number };
const FIRST: Plan = { tag: false, host: true, failed: false, held: false, answers: 2, last: [], release: [], place: 0 };

/** One provider: how many of its calls failed and when, which ones, what it answers and what waits for it. Under them how long it takes and all its calls. Its address is known at once, the rest comes with its file. */
export function ProviderRead({ host, isChosen, at: { show }, step }: { /** Left out while the list is on its way. */ host: string | undefined; /** Somebody asked for it: its name is in the bar. */ isChosen: boolean; at: ProviderSearch; step: (patch: ProviderSearch) => void }) {
  const { from, to, custom } = useScope();
  const zoom = useZoom();
  const list: List = show === "latest" || show === "failed" ? show : "slow";
  const asked = useScoped(providerPageFn, { host: host ?? "", calls: list }, { moves: ["calls"], enabled: host !== undefined });
  const kept = usePlan("provider", asked.data && planOf(asked.data), FIRST);
  const file = (one?: ProviderPage, known?: ProviderPage) => {
    // With nothing in the period, what stands is what is known of it.
    const isStill = known !== undefined && !one;
    const plan = isStill ? planOf(known) : kept;
    const waits = !known;
    const { failed, held } = one ? { failed: one.failed > 0, held: one.waiting.length > 0 } : plan;
    return (
      <ChartGroup key={host} period={[from, to]} now={custom ? undefined : to} onZoom={zoom}>
        <ObjectHeader kind="provider" tone={one?.trouble ? "bad" : undefined} name={known?.name} tag={one ? <TroubleTag trouble={one.trouble} /> : waits && plan.tag && <Hole w={128} as="tag" />} menu={host && <More host={host} last={isStill ? known.last?.trace : undefined} />}
          facts={<Asked of={one} />}>{known ? known.name !== known.host && known.host : plan.host && <Hole w={120} />}</ObjectHeader>
        <Sheet>
          {!isStill && <Block span={7} kind="traces" title={failed ? "Failed calls" : "Latest calls"} actions={failed && (one ? one.last && <ButtonLink render={<Go {...toOf(traceOf(one.last.trace))} />}>Open last</ButtonLink> : <Hole w={78} as="control" />)}><First calls={one?.first} /></Block>}
          <Parts span={isStill ? 12 : 5}>
            {!isStill && <Block kind="message" title="Answers"><Answers codes={one?.codes} waiting={plan.answers} /></Block>}
            {held ? <WaitingFor queues={known?.waiting} /> : <CalledBy of={known?.callers} over={isStill ? "30 days" : undefined} />}
          </Parts>
          {!isStill && <Block kind="chart" title="Call time" meta={one?.previous ? `was ${length(one.previous.p95)}` : undefined}><Took of={one} /></Block>}
          <About one={known} plan={plan} />
          {!isStill && <Block kind="provider" title="Calls" actions={!isChosen && host && <ButtonLink render={<Go {...toOf(providerOf(host))} />}>All</ButtonLink>} tabs={<Tabs label="Calls" waiting={!one} value={show ?? "slow"} onChange={(next) => step({ show: next === "slow" ? undefined : (next as ProviderSearch["show"]) })} tabs={[...(["slow", "latest", ...(failed ? ["failed" as const] : [])] as const).map((value) => ({ value, label: LISTED[value] })), { value: "kinds", label: "By kind", count: one?.kinds.length }, ...(held ? [{ value: "callers", label: "Called by", count: one?.callers.length }] : [])]} />}>
            {show === "kinds" ? <Kinds one={one} /> : show === "callers" ? <Callers one={one} /> : <Calls one={one} list={list} most={isChosen ? undefined : BESIDE} />}
          </Block>}
        </Sheet>
      </ChartGroup>
    );
  };
  return <OneThing of={asked} fn={providerPageFn} asks={{ host: host ?? "", calls: "latest" }} last={({ list }) => list[0]?.at}>{(one, known) => <>{isChosen && known && <PageName>{known.name}</PageName>}{file(one, known)}</>}</OneThing>;
}

const planOf = (one: ProviderPage): Plan => ({
  tag: one.trouble !== null, host: one.name !== one.host, failed: one.failed > 0, held: one.waiting.length > 0, answers: one.codes.length,
  last: lastOf(one)?.map(([name]) => name) ?? [], release: namesOf(releaseOf(one)), place: one.place?.source ? linesOf(one.place.source, true) : 0,
});

/** How many calls failed, over each length of time: all of them, and in the red those that failed. */
function Asked({ of }: { of: ProviderPage | undefined }) {
  const drawn = { title: "Calls", kind: "bars", height: 310, quiet: true } as const;
  if (!of) return <><Measure /><Chart waiting {...drawn} /></>;
  const { calls, failed, p95, start, step, series } = of;
  const wide = lengthsIn(series.asked.length, BARS);
  return (
    <>
      <Measure value={count(failed || calls)} bad={failed > 0} label={failed ? `of ${count(calls)} failed` : "calls"} aside={<>p95 <strong><Amount>{length(p95)}</Amount></strong></>} />
      <Chart {...drawn} start={start} step={step * wide} format={count} series={[{ id: "asked", label: "Calls", tone: 1, values: narrowed(series.asked, BARS) }, { id: "refused", label: "Failed", tone: "bad", values: narrowed(series.refused, BARS) }]} />
    </>
  );
}

function Took({ of }: { of: ProviderPage | undefined }) {
  const drawn = { title: "Time of a call", kind: "line", height: 180 } as const;
  const lines = [{ id: "p95", label: "p95", tone: 1, fill: true }, { id: "usual", label: "Half of them", tone: 2 }] as const;
  return of ? <Chart {...drawn} format={length} start={of.start} step={of.step} names series={lines.map((line) => ({ ...line, values: of.series[line.id], whole: of[line.id] }))} /> : <Chart waiting {...drawn} names series={lines} />;
}

/** Each answer it gave, against the one it gives the most. */
function Answers({ codes, waiting }: { codes: ProviderPage["codes"] | undefined; waiting: number }) {
  const most = Math.max(1, ...(codes ?? []).map(({ n }) => n));
  return <Listed label="Answers by status" waiting={codes ? false : waiting}>{codes?.map(({ status, n, failed }) => <Line key={status} name={status ? String(status) : failed ? "None" : "Not said"} state={<Meter value={n} of={most} bad={failed} label={[`${count(n)} calls`, failed > 0 && `${count(failed)} failed`].filter(Boolean).join(", ")} />} figure={<strong>{count(n)}</strong>} />)}</Listed>;
}

const CallName = ({ of: { method, call: name } }: { of: { method: string; call: string } }) => <Ident lead={name.startsWith("/") ? method : undefined}>{name || "Unnamed"}</Ident>;
/** No status: the call never got an answer. */
const answerOf = (status: number, failed: boolean) => (status ? <Read as="status">{String(status)}</Read> : failed ? "None" : "");

type Call = ProviderPage["list"][number];
const call = columnsOf<Call>();
const callsOf = (narrow: boolean): Columns<Call> => [
  call.accessor("at", { header: "At", enableSorting: false, cell: (cell) => when(cell.getValue(), narrow ? "short" : "full"), meta: { width: "136px", phone: "72px", waits: "word" } }),
  call.accessor("call", { header: "Call", enableSorting: false, cell: ({ row }) => <CallName of={row.original} />, meta: { width: "minmax(180px, 1.5fr)", waits: "call" } }),
  call.accessor("entry", { header: "From", enableSorting: false, cell: ({ row: { original } }) => original.entry && <Name of={askerOf(original)} plain bare />, meta: { width: "minmax(170px, 1fr)", phone: false, waits: "call" } }),
  call.accessor("status", { header: "Answer", enableSorting: false, cell: ({ row: { original } }) => (original.failed ? <State tone="bad">{answerOf(original.status, true)}</State> : answerOf(original.status, false)), meta: { width: "72px", align: "end" } }),
  call.accessor("took", { header: "Took", enableSorting: false, cell: (cell) => length(cell.getValue()), meta: { width: "88px", align: "end", phone: false } }),
];
type CallKey = Pick<Call, "trace" | "at" | "took">;
const idOf = ({ trace, at, took }: CallKey) => `${trace} ${at} ${took}`;
const traceOf = (id: string) => ({ is: "trace", id: id.split(" ")[0]! }) as const;
/** Beside the list of all providers, the first ones. All of them are on its own page. */
const BESIDE = 12;
function Calls({ one, list, most }: { one: ProviderPage | undefined; list: List; most?: number }) {
  const open = useOpen();
  const narrow = useNarrow();
  return <Table label={`${LISTED[list]} calls`} fit most={most} columns={callsOf(narrow)} rows={one?.listed === list ? one.list : undefined} rowId={idOf} onOpen={(id) => open(traceOf(id))} empty={<Empty>No call failed</Empty>} />;
}

type FirstCall = ProviderPage["first"][number];
const one = columnsOf<FirstCall>();
const FIRST_CALLS: Columns<FirstCall> = [
  one.accessor("at", { header: "At", enableSorting: false, cell: (cell) => when(cell.getValue(), "full"), meta: { width: "136px", waits: "word" } }),
  one.accessor("call", { header: "Call", enableSorting: false, cell: (cell) => <Ident>{cell.getValue() || "Unnamed"}</Ident>, meta: { width: "minmax(120px, 1fr)", waits: "call" } }),
  one.accessor("took", { header: "Took", enableSorting: false, cell: (cell) => length(cell.getValue()), meta: { width: "88px", align: "end" } }),
];
/** Those that failed last. When none did, the last ones. */
function First({ calls }: { calls: readonly FirstCall[] | undefined }) {
  const open = useOpen();
  return <Table label="First calls" fit columns={FIRST_CALLS} rows={calls && [...calls]} rowId={(call) => idOf(call)} onOpen={(id) => open(traceOf(id))} empty="" />;
}

type Kind = ProviderPage["kinds"][number];
const kind = columnsOf<Kind>();
const KIND: Columns<Kind> = [
  kind.accessor("call", { header: "Call", cell: ({ row }) => <CallName of={row.original} />, meta: { width: "minmax(180px, 1fr)", waits: "call" } }),
  kind.accessor("calls", { header: "Calls", cell: (cell) => count(cell.getValue()), meta: { width: "104px", align: "end", phone: false } }),
  kind.accessor("failed", { header: "Failed", cell: (cell) => { const failed = cell.getValue(); return failed === null ? "–" : failed ? share(failed) : "0"; }, meta: { width: "92px", align: "end" } }),
  kind.accessor("p95", { header: "p95", cell: (cell) => length(cell.getValue()), meta: { width: "92px", align: "end", phone: false } }),
];
const Kinds = ({ one }: { one: ProviderPage | undefined }) => <Table label="Kinds of calls" fit columns={KIND} rows={one?.kinds} rowId={({ method, call: name }) => `${method} ${name}`} empty="" />;

/** Its address is known before anything else is. */
function More({ host, last }: { host: string; /** The trace of its last failure, when the page has no list of them. */ last?: string }) {
  const open = useOpen();
  return <ThingMenu of={providerOf(host)} isOpen kind="secondary">{last && <MenuItem icon="traces" onSelect={() => open(traceOf(last))}>Open last failure</MenuItem>}<MenuItem icon="copy" onSelect={() => copyText(host)}>Copy its address</MenuItem></ThingMenu>;
}

type Caller = ProviderPage["callers"][number];
const caller = columnsOf<Caller>();
const CALLERS: Columns<Caller> = [
  caller.accessor("entry", { header: "From", enableSorting: false, cell: ({ row: { original } }) => <Name of={askerOf(original)} plain bare />, meta: { width: "minmax(140px, 1fr)", waits: "call" } }),
  caller.accessor("calls", { header: "Calls", enableSorting: false, cell: (cell) => count(cell.getValue()), meta: { width: "88px", align: "end" } }),
];
function Callers({ one }: { one: ProviderPage | undefined }) {
  const open = useOpen();
  return <Table label="Called by" fit columns={CALLERS} rows={one?.callers} rowId={({ entry }) => entry} onOpen={(entry) => open(askerOf(one!.callers.find((each) => each.entry === entry)!))} empty={<Empty>Nobody known</Empty>} />;
}
/** "HTTP 429 POSTWING_THROTTLED" next to a 429 says the number twice. */
const shortSaid = ({ status, says }: { status: number; says: string }) => says.replace(new RegExp(`^(?:HTTP )?${status || "HTTP"}\\s*`), "");

/** What it said when it last failed. */
function lastOf({ last, trouble }: ProviderPage) {
  if (!last) return null;
  return [
    ["At", when(last.at, "full")] as const,
    ["Answer", answerOf(last.status, true)] as const,
    ...(last.says ? [["Says", <Ident key="says">{shortSaid(last)}</Ident>] as const] : []),
    ["To", <CallName key="to" of={last} />] as const,
    ...(trouble?.allowed == null ? [] : [["Allowed", `${count(trouble.allowed)} a minute`] as const]),
  ];
}
/** The release since which it fails, or takes longer. */
function releaseOf({ change }: ProviderPage): Did | null {
  if (!change || !(change.failing || change.slower)) return null;
  const { before, after } = change;
  return {
    version: change.version, at: change.at,
    did: [
      ...(change.failing ? [["Failed", arrow(share(before.failed / before.calls), share(after.failed / after.calls)), true] as const] : []),
      ...(change.slower ? [["p95", arrow(length(before.p95), length(after.p95))] as const] : []),
    ],
  };
}

/** Where the app calls it. */
const placeOf = ({ path, line }: NonNullable<ProviderPage["place"]>) => `${path.split("/").at(-1)}:${line}`;

/** What it said last, the release that did it and the line that calls it. One that is alone has the whole line. */
function About({ one, plan }: { one: ProviderPage | undefined; plan: Plan }) {
  const last = one && lastOf(one);
  const { place } = one ?? {};
  const span = plan.last.length > 0 && plan.release.length > 0 ? 6 : 12;
  return (
    <>
      {plan.last.length > 0 && <Block span={span} kind="message" title="Last failure">{last ? <Pairs rows={last} /> : <Pairs waiting={plan.last} />}</Block>}
      <Brought span={span} of={one && releaseOf(one)} waiting={plan.release} />
      {one ? place && <Block kind="service" title={<Ident>{placeOf(place)}</Ident>} meta={place.name}>{place.source && <Lines source={place.source} short />}</Block>
        : plan.place > 0 && <Block kind="service" title={<Hole w={132} />}><Code lang="ts" waiting={plan.place} /></Block>}
    </>
  );
}
