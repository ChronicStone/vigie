import { useState } from "react";
import { shortRelease } from "../../../server/lib/short-release.ts";
import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import type { StatementPage, StatementRun } from "@server/api/statements.ts";
import { statementPageFn } from "@web/fns/statements.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo, useOpen, useZoom } from "@web/lib/go.tsx";
import { isSeldom, paceOf, ratesOf } from "@web/lib/rate.ts";
import { at as when, clock, count, rate, share } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Block, Button, ButtonLink, Chart, ChartGroup, Code, columnsOf, Empty, Figures, Hole, MenuItem, Name, ObjectHeader, Parts, Sheet, Stack, Table, ThingMenu, usePlan, type ChartSeries, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { Brought, namesOf, type Did } from "../services/brought.tsx";
import { arrow, newAt, toCome, was } from "../services/plan.ts";
import { codeOfStatement } from "../services/sql.ts";
import { askerOf, ran, wholeOf } from "../services/said.ts";
import { queryOf, StatementTag, statementWrong } from "../services/statement.tsx";
import { Again, AROUND, aroundOf, CalledBy, Places, Sql, type Around } from "../services/statement-parts.tsx";
import { PageName } from "../shell/bar.tsx";
import { OneThing } from "../shell/one-thing.tsx";

const ABOUT = ["calls", "each", "rows", "share"] as const;
type About = (typeof ABOUT)[number];
export const Route = createFileRoute("/_app/services/database/$hash")({ validateSearch: z.object({ about: z.enum(ABOUT).optional().catch(undefined) }), staticData: { tools: ["services", "period", "live"] }, component: OneStatement });

const RUNS = { calls: "slow", each: "slow", rows: "rows", share: "latest" } as const;
const TITLE: Record<About, string> = { calls: "Slowest calls", each: "Slowest calls", rows: "Most rows", share: "Latest calls" };

/** What stands on the page of a query, for the next time it waits. `error`: the lines of its last one. */
type Plan = { figures: FigureToCome[]; tag: number; act: number; around: Around; error: number; release: string[]; rows: boolean; alone: boolean; isSeldom: boolean };
const FIRST: Plan = {
  figures: [{ id: "calls", label: "Calls" }, { id: "each", label: "Each" }, { id: "rows", label: "Rows" }, { id: "share", label: "Share of the database" }],
  tag: 0, act: 100, around: AROUND, error: 0, release: [], rows: true, alone: false, isSeldom: false,
};

function OneStatement() {
  const { hash } = Route.useParams();
  const { at: { about = "calls" }, step } = useAddress(Route);
  const { from, to, custom } = useScope();
  const zoom = useZoom();
  const asked = useScoped(statementPageFn, { hash, runs: RUNS[about] }, { moves: ["runs"] });
  const plan = usePlan("query", asked.data && planOf(asked.data, [from, to]), FIRST);
  const file = (one?: StatementPage, known?: StatementPage) => {
    const release = one && releaseOf(one);
    const events = one?.releases.map(({ at, version }) => ({ at, label: shortRelease(version), ...(release?.version === version && release.did.some(([, , isBad]) => isBad) && { tone: "bad" as const }) }));
    const common = { label: "This query", value: about, onChange: (next: string) => step({ about: next === "calls" ? undefined : (next as About) }) };
    const under = known ? known.failure !== null || known.places.some(({ source }) => source) : plan.error > 0 || plan.around.places.length > 0;
    return (
      <ChartGroup key={hash} period={[from, to]} events={events} now={custom ? undefined : to} onZoom={zoom}>
        <ObjectHeader kind="database" tone={one && statementWrong(one.fault) ? "bad" : undefined} name={known && codeOfStatement(known)} mono
          tag={one ? <StatementTag fault={one.fault} within={one.callers[0]?.job ? "run" : "request"} /> : !known && plan.tag > 0 && <Hole w={plan.tag} as="tag" />}
          menu={known ? <More one={known} /> : "waits"} actions={known ? <Act one={known} /> : plan.act > 0 && <Hole w={plan.act} as="control" />}
          facts={one ? <Figures {...common} figures={figuresOf(one, [from, to])} /> : <Figures {...common} waiting figures={plan.figures} />} />
        <Sheet fills>
          <Parts span={8}>
            <Plot one={one} about={about} plan={plan} period={[from, to]} />
            {known && !one ? <Runs one={known} about="share" rows={plan.rows} over="30 days" /> : <Runs one={one} about={about} rows={plan.rows} />}
          </Parts>
          <Parts span={4}>
            <Sql key={hash} one={known} plan={plan.around} />
            <CalledBy one={known} plan={plan.around} />
            <Brought of={release} waiting={known ? [] : plan.release} />
          </Parts>
        </Sheet>
        {under && (
          <Sheet>
            {known ? known.failure && <Block kind="issue" title="Last error"><Stack>{known.failure}</Stack></Block> : plan.error > 0 && <Block kind="issue" title="Last error"><Code lang="text" waiting={plan.error} /></Block>}
            <Places one={known} waiting={plan.around.places} />
          </Sheet>
        )}
      </ChartGroup>
    );
  };
  return <OneThing of={asked} fn={statementPageFn} asks={{ hash, runs: "latest" }} last={({ list }) => list[0]?.at}>{(one, known) => <>{known && <PageName>{codeOfStatement(known)}</PageName>}{file(one, known)}</>}</OneThing>;
}

/** Facts in one strip: the chosen one is drawn under it. */
function figuresOf(one: StatementPage, period: readonly [number, number]): Figure[] {
  const { series, start, previous, born, fault } = one;
  const read = <T,>(values: readonly (T | null)[], say: (value: T) => string) => (time: number) => { const value = values[Math.floor((time - start) / one.step)]; return value === null || value === undefined ? null : { value: say(value) }; };
  const calls = drawnCalls(one, period);
  return [
    { id: "calls", ...paceOf("Calls", one.perMinute, period, previous?.perMinute), ...(born && { note: newAt(born.at) }), tone: fault?.kind === "queries" ? "bad" : undefined, at: read(calls.values, calls.format) },
    { id: "each", label: "Each", value: ran(one.each), note: `p95 ${ran(one.p95)}`, at: read(series.each, ran) },
    ...(one.rows === null ? [] : [{ id: "rows", label: "Rows", value: count(one.rows), at: read(series.rows, count) } satisfies Figure]),
    { id: "share", label: "Share of the database", value: share(one.share), note: previous ? was(share(previous.share), share(one.share)) : undefined, at: read(series.share, share) },
  ];
}
/** A minute, or as they came when they are few. */
const drawnCalls = ({ perMinute, series, start, step }: StatementPage, period: readonly [number, number]) => (isSeldom(perMinute) ? { values: series.calls, format: count } : { values: ratesOf({ start, step, values: series.calls }, period), format: rate });

/** It runs once in each step: its p95 is its time, and two lines would lie one on the other. */
const isAlone = ({ series }: StatementPage) => series.each.every((each, at) => Math.abs((each ?? 0) - (series.p95[at] ?? 0)) < 0.01 * (each ?? 0) + 0.01);
const planOf = (one: StatementPage, period: readonly [number, number]): Plan => ({
  figures: toCome(figuresOf(one, period)), tag: one.fault === null ? 0 : one.fault.kind === "queries" ? 148 : 72, act: one.list[0] ? 92 : one.callers[0] ? 98 : 0,
  around: aroundOf(one), error: one.failure ? one.failure.split("\n").length : 0, release: namesOf(releaseOf(one)), rows: one.rows !== null, alone: isAlone(one), isSeldom: isSeldom(one.perMinute),
});

function Plot({ one, about, plan, period }: { one: StatementPage | undefined; about: About; plan: Plan; period: readonly [number, number] }) {
  const { series, start = 0, step = 60_000 } = one ?? {};
  const calls = one && drawnCalls(one, period);
  const drawn: { title: string; kind: "line" | "steps" | "count"; max?: number; format?: (value: number) => string; series: ChartSeries[] } = {
    calls: { title: plan.isSeldom ? "Calls" : "Calls a minute", kind: plan.isSeldom ? "count" as const : "line" as const, format: calls?.format, series: [{ id: "calls", label: "Calls", tone: 1 as const, values: calls?.values ?? [], fill: true }] },
    each: { title: "Time of a call", kind: "line" as const, format: ran, series: [{ id: "each", label: plan.alone ? "Each" : "Average", tone: 1 as const, values: series?.each ?? [], fill: true }, ...(plan.alone ? [] : [{ id: "p95", label: "p95", tone: 2 as const, values: series?.p95 ?? [] }])] },
    rows: { title: "Rows returned", kind: "steps" as const, series: [{ id: "rows", label: "Rows, average", tone: 1 as const, values: series?.rows ?? [], fill: true }] },
    share: { title: "Share of the database", kind: "steps" as const, max: series && wholeOf(series.share), format: share, series: [{ id: "share", label: "Share", tone: 1 as const, values: series?.share ?? [], fill: true }] },
  }[about];
  const common = { height: 228, quiet: drawn.series.length === 1, names: true } as const;
  return <Block fills kind="chart" title={drawn.title}>{one ? <Chart {...drawn} {...common} start={start} step={step} /> : <Chart waiting title={drawn.title} kind={drawn.kind} series={drawn.series} {...common} />}</Block>;
}

/** To the second today, and the day before that. */
const momentOf = (time: number, narrow: boolean) => (when(time).includes(":") ? clock(time, "second") : when(time, narrow ? "short" : "full"));
const MOST = 6;
const run = columnsOf<StatementRun>();
const runsOf = (rows: boolean, narrow: boolean): Columns<StatementRun> => [
  run.accessor("at", { header: "At", enableSorting: false, cell: (cell) => momentOf(cell.getValue(), narrow), meta: { width: "128px", phone: "88px", waits: "word", quiet: true } }),
  run.accessor("entry", { header: "From", enableSorting: false, cell: ({ row: { original } }) => original.entry && <Name of={askerOf(original)} plain bare inline />, meta: { width: "minmax(180px, 1fr)", phone: "minmax(140px, 1fr)", waits: "call" } }),
  run.accessor("times", { header: "Same request", enableSorting: false, cell: ({ row: { original } }) => <Again {...original} />, meta: { width: "112px", align: "end", phone: false, quiet: true } }),
  ...(rows ? [run.accessor("rows", { header: "Rows", enableSorting: false, cell: (cell) => count(cell.getValue(), "short"), meta: { width: "76px", align: "end" as const, phone: false as const } })] : []),
  run.accessor("took", { header: "Took", enableSorting: false, cell: (cell) => <strong><Amount>{ran(cell.getValue())}</Amount></strong>, meta: { width: "104px", phone: "88px", align: "end" } }),
];
/** One line for each request, by the call of it that comes first in the list. */
function Runs({ one, about, rows, over }: { one: StatementPage | undefined; about: About; rows: boolean; /** How far back they were looked for, when the period has none. */ over?: string }) {
  const open = useOpen();
  const narrow = useNarrow();
  const [isWhole, setWhole] = useState(false);
  const list = one?.listed === RUNS[about] ? one.list : undefined;
  return (
    <Block kind="clock" title={TITLE[about]} meta={over} actions={(one?.list.length ?? 0) > MOST && <Button onClick={() => setWhole(!isWhole)}>{isWhole ? "Show less" : "Show all"}</Button>}>
      <Table label={TITLE[about]} fit tall first={MOST} most={isWhole ? undefined : MOST} columns={runsOf(rows, narrow)} rows={list} rowId={({ trace, at, took }) => `${trace} ${at} ${took}`} onOpen={(id) => open({ is: "trace", id: id.split(" ")[0]! })} empty={<Empty>No call</Empty>} />
    </Block>
  );
}

const More = ({ one }: { one: StatementPage }) => {
  const go = useGo();
  const { to } = toOf({ is: "table", name: one.table });
  return <ThingMenu of={queryOf(one)} isOpen kind="secondary">{one.table && <MenuItem icon="open" onSelect={() => go(to)}>Open its table</MenuItem>}</ThingMenu>;
};
/** The one thing to do about it: see one call whole, or the page of who asks. */
function Act({ one: { list: [slowest], callers: [first] } }: { one: StatementPage }) {
  if (slowest) return <ButtonLink kind="primary" render={<Go {...toOf({ is: "trace", id: slowest.trace })} />}>Open trace</ButtonLink>;
  return first && <ButtonLink render={<Go {...toOf(askerOf(first))} />}>{first.job ? "Open job" : "Open route"}</ButtonLink>;
}

/** What it does on each side of the last release that runs it. In the red only what that release broke. */
function releaseOf({ release, change, fault }: StatementPage): Did | null {
  if (!release) return null;
  const { before, after } = release;
  return {
    version: release.version, at: release.at,
    did: [
      ["Calls", `${arrow(before ? rate(before.perMinute) : "0", rate(after.perMinute))} /min`, fault?.kind === "queries"],
      ["Each", before ? arrow(ran(before.each), ran(after.each)) : ran(after.each)],
      ["Share of the database", arrow(share(before?.share ?? 0), share(after.share))],
      ...(change?.failing ? [["Failed", arrow(share(change.before.failed / change.before.calls), share(change.after.failed / change.after.calls)), true] as const] : []),
    ],
  };
}
