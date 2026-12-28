import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import type { StatementPage, StatementRun } from "@server/api/statements.ts";
import { statementPageFn } from "@web/fns/statements.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useOpen, useZoom } from "@web/lib/go.tsx";
import { pace } from "@web/lib/rate.ts";
import { at as when, count, rate, share } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, Chart, ChartGroup, Code, columnsOf, Empty, Figures, Hole, longestOf, Name, ObjectHeader, Shares, Split, Stack, Table, usePlan, type ChartSeries, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Brought, namesOf, type Did } from "../services/brought.tsx";
import { arrow, newAt, toCome } from "../services/plan.ts";
import { titleOfStatement } from "../services/sql.ts";
import { AROUND, aroundOf, askerOf, CalledBy, Places, ran, Sql, StatementTag, statementWrong, wholeOf, type Around } from "../services/statement.tsx";
import { PageName } from "../shell/bar.tsx";

const ABOUT = ["each", "calls", "rows", "share"] as const;
type About = (typeof ABOUT)[number];
export const Route = createFileRoute("/_app/services/database/$hash")({ validateSearch: z.object({ about: z.enum(ABOUT).optional().catch(undefined) }), staticData: { tools: ["services", "period", "live"] }, component: OneStatement });

const RUNS = { each: "slow", calls: "latest", rows: "rows", share: "slow" } as const;
const TITLE: Record<About, string> = { each: "Slowest calls", calls: "Latest calls", rows: "Most rows", share: "Slowest calls" };
const DRAWN: Record<About, string> = { each: "Time of a call", calls: "Calls", rows: "Rows returned", share: "Share of the database" };

/** What stands on the page of a query, for the next time it waits. `error`: the lines of its last one. */
type Plan = { figures: FigureToCome[]; tag: boolean; act: number; around: Around; error: number; release: string[]; rows: boolean; alone: boolean };
const FIRST: Plan = {
  figures: [{ id: "calls", label: "Calls a minute", trend: true }, { id: "each", label: "Each", trend: true }, { id: "rows", label: "Rows returned", trend: true }, { id: "share", label: "Share of the database", trend: true }],
  tag: false, act: 148, around: AROUND, error: 0, release: [], rows: true, alone: false,
};

function OneStatement() {
  const { hash } = Route.useParams();
  const { at: { about = "each" }, step } = useAddress(Route);
  const { from, to, custom } = useScope();
  const zoom = useZoom();
  const asked = useScoped(statementPageFn, { hash, runs: RUNS[about] }, { moves: ["runs"] });
  const plan = usePlan("query", asked.data && planOf(asked.data, [from, to]), FIRST);
  const file = (one?: StatementPage) => {
    const release = one && releaseOf(one);
    const events = one?.releases.map(({ at, version }) => ({ at, label: shortRelease(version), ...(release?.version === version && { tone: "bad" as const }) }));
    const common = { label: "This query", value: about, onChange: (next: string) => step({ about: next === "each" ? undefined : (next as About) }) };
    return (
      <ChartGroup key={hash} period={[from, to]} events={events} now={custom ? undefined : to} onZoom={zoom}>
        <ObjectHeader kind="database" tone={one && statementWrong(one.fault) ? "bad" : undefined} name={one && titleOfStatement(one)} mono tag={one ? <StatementTag fault={one.fault} /> : plan.tag && <Hole w={48} />} actions={one ? <Act one={one} /> : plan.act > 0 && <Hole w={plan.act} as="control" />}
          facts={one ? <Figures {...common} figures={figuresOf(one, [from, to])} /> : <Figures {...common} waiting figures={plan.figures} />} />
        <Split label="Around this query" rail={<Beside one={one} plan={plan} />}>
          <Block kind="chart" title={DRAWN[about]}><Plot one={one} about={about} alone={plan.alone} /></Block>
          <Block kind="traces" title={TITLE[about]}><Runs one={one} about={about} rows={plan.rows} /></Block>
        </Split>
      </ChartGroup>
    );
  };
  return <Answer of={asked} waiting={file()}>{(one) => <><PageName>{titleOfStatement(one)}</PageName>{file(one)}</>}</Answer>;
}

function figuresOf(one: StatementPage, period: readonly [number, number]): Figure[] {
  const { series, start, previous, born, fault } = one;
  const read = <T,>(values: readonly (T | null)[], say: (value: T) => string) => (time: number) => { const value = values[Math.floor((time - start) / one.step)]; return value === null || value === undefined ? null : { value: say(value) }; };
  const minutes = one.step / 60_000;
  return [
    { id: "calls", ...pace("Calls", one.perMinute, period, previous?.perMinute), ...(born && { note: newAt(born.at) }), tone: fault?.kind === "queries" ? "bad" : undefined, trend: series.calls.slice(0, -1), at: read(series.calls, (n) => rate(n / minutes)) },
    { id: "each", label: "Each", value: ran(one.each), note: `p95 ${ran(one.p95)}`, trend: series.each, at: read(series.each, ran) },
    ...(one.rows === null ? [] : [{ id: "rows", label: "Rows returned", value: count(one.rows), trend: series.rows, at: read(series.rows, count) } satisfies Figure]),
    { id: "share", label: "Share of the database", value: share(one.share), trend: series.share, at: read(series.share, share) },
  ];
}

/** It runs once in each step: its p95 is its time, and two lines would lie one on the other. */
const isAlone = ({ series }: StatementPage) => series.each.every((each, at) => Math.abs((each ?? 0) - (series.p95[at] ?? 0)) < 0.01 * (each ?? 0) + 0.01);
const planOf = (one: StatementPage, period: readonly [number, number]): Plan => ({
  figures: toCome(figuresOf(one, period)), tag: one.fault !== null, act: one.list[0] ? 172 : one.callers[0] ? 118 : 0,
  around: aroundOf(one), error: one.failure ? one.failure.split("\n").length : 0, release: namesOf(releaseOf(one)), rows: one.rows !== null, alone: isAlone(one),
});

function Plot({ one, about, alone }: { one: StatementPage | undefined; about: About; alone: boolean }) {
  const { series, start = 0, step = 60_000 } = one ?? {};
  const drawn: { title: string; kind: "line" | "steps" | "count"; max?: number; format?: (value: number) => string; series: ChartSeries[] } = {
    calls: { title: "Calls", kind: "count" as const, series: [{ id: "calls", label: "Calls", tone: 1 as const, values: series?.calls ?? [] }] },
    rows: { title: "Rows returned by one call", kind: "steps" as const, series: [{ id: "rows", label: "Rows, average", tone: 1 as const, values: series?.rows ?? [], fill: true }] },
    share: { title: "Share of the database", kind: "steps" as const, max: series && wholeOf(series.share), format: share, series: [{ id: "share", label: "Share", tone: 1 as const, values: series?.share ?? [], fill: true }] },
    each: { title: "Time of one call", kind: "line" as const, format: ran, series: [{ id: "p95", label: alone ? "Each" : "p95", tone: 1 as const, values: series?.p95 ?? [], fill: true }, ...(alone ? [] : [{ id: "each", label: "Average", tone: 2 as const, values: series?.each ?? [] }])] },
  }[about];
  return one ? <Chart {...drawn} start={start} step={step} height={220} names /> : <Chart waiting title={drawn.title} kind={drawn.kind} series={drawn.series} height={220} names />;
}

const run = columnsOf<StatementRun>();
const runsOf = (most: number, rows: boolean, narrow: boolean): Columns<StatementRun> => [
  run.accessor("at", { header: "At", enableSorting: false, cell: (cell) => when(cell.getValue(), narrow ? "short" : "full"), meta: { width: "132px", phone: "72px", waits: "word" } }),
  run.accessor("entry", { header: "From", enableSorting: false, cell: ({ row: { original } }) => original.entry && <Name of={askerOf(original)} plain bare />, meta: { width: "minmax(220px, 3fr)", phone: "minmax(180px, 1fr)", waits: "call" } }),
  ...(rows ? [run.accessor("rows", { header: "Rows", enableSorting: false, cell: (cell) => count(cell.getValue()), meta: { width: "68px", align: "end" as const, phone: false as const } })] : []),
  run.accessor((each) => each.took, { id: "bar", header: "Time", enableSorting: false, cell: (cell) => <Shares parts={[{ id: "database", label: "Database", value: cell.getValue(), as: "database" }]} of={most} format={ran} />, meta: { width: "minmax(80px, 0.8fr)", phone: false, waits: "bar" } }),
  run.accessor("took", { header: "Took", enableSorting: false, cell: (cell) => ran(cell.getValue()), meta: { width: "88px", align: "end" } }),
];
function Runs({ one, about, rows }: { one: StatementPage | undefined; about: About; rows: boolean }) {
  const open = useOpen();
  const narrow = useNarrow();
  return <Table label={TITLE[about]} fit columns={runsOf(longestOf(one?.list.map(({ took }) => took) ?? []), rows, narrow)} rows={one?.listed === RUNS[about] ? one.list : undefined} rowId={({ trace, at, took }) => `${trace} ${at} ${took}`} onOpen={(id) => open({ is: "trace", id: id.split(" ")[0]! })} empty={<Empty>No call</Empty>} />;
}

/** The one thing to do about it: see one call whole, or the page of who asks. */
function Act({ one: { list: [slowest], callers: [first] } }: { one: StatementPage }) {
  if (slowest) return <ButtonLink kind="primary" render={<Go {...toOf({ is: "trace", id: slowest.trace })} />}>Open slowest trace</ButtonLink>;
  return first && <ButtonLink render={<Go {...toOf(askerOf(first))} />}>{first.job ? "Open job" : "Open route"}</ButtonLink>;
}

function releaseOf({ change, born }: StatementPage): Did | null {
  if (born) return { version: born.version, did: [["Live since", when(born.at)]] };
  if (!change || !(change.slower || change.failing || change.queries)) return null;
  const { before, after } = change;
  return {
    version: change.version,
    did: [
      ["Live since", when(change.at)],
      ...(change.slower ? [["p95", arrow(ran(before.p95), ran(after.p95))] as const] : []),
      ...(change.failing ? [["Failed", arrow(share(before.failed / before.calls), share(after.failed / after.calls))] as const] : []),
      ...(change.queries ? [["Times a call", arrow(count(before.queries), count(after.queries))] as const] : []),
    ],
  };
}

function Beside({ one, plan }: { one: StatementPage | undefined; plan: Plan }) {
  return (
    <>
      {one ? one.failure && <Block kind="issue" title="Last error"><Stack>{one.failure}</Stack></Block> : plan.error > 0 && <Block kind="issue" title="Last error"><Code lang="text" waiting={plan.error} /></Block>}
      <Sql statement={one?.statement} lines={plan.around.sql} />
      <Places one={one} waiting={plan.around.places} />
      <CalledBy one={one} waiting={plan.around.callers} />
      <Brought of={one && releaseOf(one)} waiting={plan.release} />
    </>
  );
}
