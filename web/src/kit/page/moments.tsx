import { useEffect, useState, type ReactNode } from "react";
import { Among, Amount, Answer, Attempts, Bars, Beats, Block, Button, type CellOf, Cells, Chart, ChartGroup, Code, columnsOf, CopyButton, Feed, FeedItem, Figures, FlowWaits, Hole, HourMap, Ident, Jam, Measure, Meter, MiniBars, ObjectHeader, OneLine, Pad, Pairs, Read, Rows, RunBars, Segmented, Sheet, Sides, StepArea, Table, Tag, Timeline, TwoSides, Within, type Column, type Columns, type DayOf, type Figure, type Kind, type TimelineStep } from "../index.ts";
import css from "./page.module.css";
import { DATA, HOUR, MINUTE, ms, msTick, NOW, random, START, tail } from "./world.ts";

const SQL = "select id, sku, quantity\nfrom cart_line";

/** Every piece that waits: what is known before its answer, then the answer. */
interface Moment { id: string; kind: Kind; title: string; waits: ReactNode; there: ReactNode }

const FIGURES: Figure[] = [{ id: "orders", label: "Orders paid", value: "394", note: "+3%", trend: tail(DATA.orders, 12, 48) }, { id: "time", label: "Response time", value: "206", unit: "ms", trend: tail(DATA.p95, 12, 48) }];
type Call = { verb: string; path: string; took: number };
const CALLS: Call[] = [["POST", "/v1/orders/:id/checkout", 409], ["GET", "/v1/search", 267], ["PATCH", "/v1/customers/:id", 235], ["GET", "/v1/accounts/:account/dashboard/overview/by-warehouse", 220]].map(([verb, path, took]) => ({ verb, path, took }) as Call);
const call = columnsOf<Call>();
const ROUTES: Columns<Call> = [
  call.accessor("path", { header: "Route", enableSorting: false, cell: ({ row: { original: { verb, path } } }) => <span className={css.call}><Read>{verb}</Read><Ident>{path}</Ident></span>, meta: { width: "minmax(140px, 1fr)", waits: "call" } }),
  call.accessor("took", { id: "bar", header: "", enableSorting: false, cell: (cell) => <Meter label="Of the slowest" value={cell.getValue()} of={409} />, meta: { width: "100px", waits: "bar" } }),
  call.accessor("took", { header: "p95", enableSorting: false, cell: (cell) => `${cell.getValue()} ms`, meta: { width: "90px", align: "end" } }),
];
const STEPS: TimelineStep[] = [{ id: "1", name: "POST checkout", start: 0, took: 409 }, { id: "2", name: "get session:*", start: 2, took: 3, depth: 1, as: "cache" }, { id: "3", name: "select from cart_line", start: 8, took: 41, depth: 1, as: "database" }, { id: "4", name: "Paynest createCharge", start: 57, took: 213, depth: 1, as: "provider" }, { id: "5", name: "insert into orders", start: 278, took: 98, depth: 1, as: "database" }, { id: "6", name: "order.confirm.email", start: 380, took: 21, depth: 1, as: "queue" }];
type Way = { name: string; sent: string; state: string };
const WAYS: Way[] = [{ name: "#shop-ops", sent: "12 today", state: "On" }, { name: "Tom Vidal", sent: "3 today", state: "On" }, { name: "https://hooks.comptoir-lune.example/vigie/incidents", sent: "none", state: "Off" }];
const WAY: Column<Way>[] = [{ head: "Channel", width: "minmax(0, 1fr)", cell: ({ name }) => name }, { head: "Sent", width: "100px", cell: ({ sent }) => sent }, { head: "State", width: "70px", cell: ({ state }) => state }];
const TIME = [{ id: "p95", label: "p95", tone: 1, values: DATA.p95, fill: true }] as const;
const MANY = [{ id: "sent", label: "Sent", tone: 1, values: DATA.jobs }, { id: "failed", label: "Failed", tone: "bad", values: DATA.jobsFailed }] as const;
const LINES = `const charge = await paynest.charges.create({\n  amount: cart.total,\n  source: card.token,\n})\nif (charge.status === "declined") throw new CardDeclined(charge)`;
const at = { start: START, step: MINUTE };
const PERIOD = { from: NOW - 6 * HOUR, to: NOW };
const BEATS = Array.from({ length: 48 }, (_, i) => random(i, 9));

const PRESENT = Array.from({ length: 24 }, (_, i): CellOf => ({ at: i, is: i === 9 || i === 20 ? "bad" : random(i, 4) > 0.45 ? "on" : "off" }));
/** A busy week with one hour that is the busiest, and three nights with nothing. */
const ASKED: DayOf[] = ["18 Dec", "19 Dec", "20 Dec", "21 Dec", "22 Dec", "23 Dec", "24 Dec"].map((name, day) => ({ name, hours: Array.from({ length: 24 }, (_, hour) => { const n = day === 6 && hour === 14 ? 9_310 : hour < 7 || day === 2 ? 0 : Math.round(random(day * 24 + hour, 7) ** 3 * 6_000); return { n, refused: hour === 11 ? Math.round(n / 4) : 0, bad: day === 6 && hour === 14 ? 2_600 : 0 }; }) }));

const ASKS = [{ name: "Postwing", failed: 0.55, calls: 214, p95: "31 s" }, { name: "Parcelo", failed: 0, calls: 100_870, p95: "58 ms" }, { name: "A provider whose name is long, in Luxembourg", failed: 0.02, calls: 31_183, p95: "447 ms" }].map((one, n) => { const values = Array.from({ length: 28 }, (_, i) => (n === 0 && i > 20 ? 0 : Math.round(40 * random(i, n + 11)))); return { ...one, values, bad: values.map((value, i) => (i % 3 === 0 ? value * one.failed : 0)) }; });
const asks = columnsOf<(typeof ASKS)[number]>();
const PROVIDERS: Columns<(typeof ASKS)[number]> = [asks.accessor("name", { header: "Provider", cell: ({ row: { original: { name, failed, calls, p95, values, bad } } }) => <OneLine name={name} note={failed > 0 && `${Math.round(failed * 100)}% failed`} bad={failed > 0.1} count={calls.toLocaleString("en-US")} figure={<Amount>{p95}</Amount>}><Bars values={values} bad={bad} /></OneLine>, meta: { width: "minmax(0, 1fr)", waits: "drawn" } })];
const OUT = [{ id: "5ce5712", before: 228, after: 154 }, { id: "4a8459e", before: 170, after: 300 }, { id: "b673c16", before: 140, after: 232, bad: true }];
const releases = columnsOf<(typeof OUT)[number]>();
const RELEASES: Columns<(typeof OUT)[number]> = [releases.accessor("id", { header: "Release", cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(80px, 1fr)" } }), releases.accessor("before", { header: "Before, since", enableSorting: false, cell: ({ row: { original } }) => <Sides {...original} of={300} />, meta: { width: "150px", waits: "bar" } }), releases.accessor("after", { header: "p95", cell: (cell) => ms(cell.getValue()), meta: { align: "end", width: "90px" } })];

const MOMENTS: Moment[] = [
  { id: "figures", kind: "boards", title: "Figures", waits: <Figures waiting label="Shop" figures={FIGURES.map(({ id, label }) => ({ id, label, trend: true }))} />, there: <Figures label="Shop" figures={FIGURES} /> },
  { id: "chart", kind: "chart", title: "Response time", waits: <Chart waiting title="Response time" height={180} />, there: <Chart {...at} title="Response time" height={180} combine="max" format={ms} formatTick={msTick} series={TIME} /> },
  { id: "bars", kind: "run", title: "Jobs", waits: <Chart waiting title="Jobs" kind="bars" height={150} series={MANY} />, there: <Chart {...at} title="Jobs" kind="bars" height={150} series={MANY} /> },
  { id: "table", kind: "traces", title: "Routes", waits: <Table fit bare label="Routes" columns={ROUTES} rows={undefined} rowId={(one) => one.path} empty="" />, there: <Table fit bare label="Routes" columns={ROUTES} rows={CALLS} rowId={(one) => one.path} empty="No route" /> },
  { id: "timeline", kind: "traces", title: "Trace", waits: <Timeline waiting label="Trace" />, there: <Timeline label="Trace" steps={STEPS} whole={409} format={ms} /> },
  { id: "measure", kind: "queue", title: "Waiting orders", waits: <><Measure /><StepArea waiting /></>, there: <><Measure value={14} label="paid orders" aside="oldest 41 min" /><StepArea values={tail(DATA.waiting, 4, 60)} /></> },
  { id: "among", kind: "database", title: "One statement", waits: <><Among waiting name="Avg" /><Within title="SQL"><Code lang="sql" waiting={2} /></Within></>, there: <><Among name="Avg" value={9.1} p95={18.8} most={22.7} format={ms} label="9.1 ms on average, 18.8 ms at p95, 22.7 ms at most" /><Within title="SQL" actions={<><Button kind="quiet">Show all</Button><CopyButton kind="quiet" text={SQL}>Copy</CopyButton></>}><Code lang="sql">{SQL}</Code></Within></> },
  { id: "pairs", kind: "run", title: "Run", waits: <Pairs waiting={["Runs on", "Order", "Tries", "Took"]} />, there: <Pairs rows={[["Runs on", "worker-2"], ["Order", <Ident key="o">order_7781</Ident>], ["Tries", "3 of 5"], ["Took", "1.24 s"]]} /> },
  { id: "runs", kind: "clock", title: "Last runs", waits: <div className={css.mini}><MiniBars waiting={24} /></div>, there: <div className={css.mini}><MiniBars values={Array.from({ length: 24 }, (_, i) => random(i, 4))} /></div> },
  { id: "code", kind: "file", title: "Code", waits: <Code waiting={5} lang="ts" from={46} />, there: <Code lang="ts" from={46}>{LINES}</Code> },
  { id: "card", kind: "bell", title: "Card", waits: <Rows label="Channels" columns={WAY} rows={undefined} rowId={(one) => one.name} />, there: <Rows label="Channels" columns={WAY} rows={WAYS} rowId={(one) => one.name} /> },
  { id: "object", kind: "queue", title: "Its header", waits: <ObjectHeader kind="queue" tag={<Hole w={90} />} actions={<Hole w={72} as="control" />} />, there: <ObjectHeader kind="queue" name="order.confirm.email" tag={<Tag tone="quiet">Late 12 min</Tag>} actions={<Button>Pause</Button>} /> },
  { id: "jam", kind: "queue", title: "What blocks it", waits: <Jam />, there: <><Jam waiting={14} kind="worker" name="worker-2" why="silent" /><Jam waiting={12_400} kind="provider" name="A provider whose name is long, in Luxembourg" why="429, too many calls in one minute" opens={{ is: "provider", name: "api.paynest.example" }} /></> },
  { id: "beats", kind: "worker", title: "Workers", waits: <Beats waiting={2} {...PERIOD} now />, there: <Beats {...PERIOD} now rows={[{ name: "worker-1", beats: BEATS, note: "64 jobs/min" }, { name: "worker-2", beats: BEATS.map((beat, i) => (i > 30 ? null : beat)), note: "silent 41 min", bad: true }]} /> },
  { id: "tries", kind: "clock", title: "A few tries", waits: <Attempts waiting label="Tries" />, there: <Attempts label="Tries" now={NOW} format={ms} next={{ name: "Try 5", at: NOW + 4_000_000 }} tries={[300, 189, 148, 412].map((took, i) => ({ id: String(i), name: `Try ${i + 1}`, at: NOW - (4 - i) ** 3 * 60_000, took, bad: true, note: "429" }))} /> },
  { id: "hundreds", kind: "clock", title: "A month of tries", waits: <Attempts waiting label="Every six hours" />, there: <Attempts label="Every six hours" now={NOW} format={ms} next={{ name: "Next", at: NOW + 1_200_000 }} tries={Array.from({ length: 125 }, (_, i) => ({ id: String(i), name: `Try ${i + 1}`, at: NOW - (125 - i) * 21_600_000 + 1_200_000, took: 14 + ((i * 37) % 11) * (i % 9 === 0 ? 4 : 1), bad: true, note: "Not delegated" }))} /> },
  { id: "took", kind: "run", title: "How long it took", waits: <RunBars waiting />, there: <RunBars format={ms} from="09:00" to="Now" runs={Array.from({ length: 24 }, (_, i) => ({ id: String(i), took: 200 + 300 * random(i, 5), bad: i === 19 }))} /> },
  { id: "cells", kind: "person", title: "Here, by day and by hour", waits: <Pad><Cells waiting={7} /></Pad>, there: <Pad><Cells cells={PRESENT.slice(0, 7)} says="4 days of 7" /><br /><Cells cells={PRESENT} says="13 hours of 24, trouble in 2" /></Pad> },
  { id: "drawn", kind: "provider", title: "Bars across a row", waits: <Table fit bare pair="drawn" label="Providers" columns={PROVIDERS} rows={undefined} rowId={(one) => one.name} empty="" />, there: <Table fit bare pair="drawn" label="Providers" columns={PROVIDERS} rows={ASKS} rowId={(one) => one.name} selected="Parcelo" onSelect={() => {}} empty="No provider" /> },
  { id: "sides", kind: "release", title: "Before, since", waits: <Table fit bare label="Releases" columns={RELEASES} rows={undefined} rowId={(one) => one.id} empty="" />, there: <Table fit bare label="Releases" columns={RELEASES} rows={OUT} rowId={(one) => one.id} selected="4a8459e" onSelect={() => {}} empty="No release" /> },
  { id: "two-sides", kind: "traces", title: "Two sides", waits: <TwoSides narrow={<><Measure /><Pairs waiting={["Requests", "Failed"]} /></>}><Chart waiting title="Time of a route" height={180} /></TwoSides>, there: <TwoSides narrow={<><Measure bad value={485} unit="ms" label="p95" aside={<>was <strong>114</strong></>} /><Pairs rows={[["Requests", "1,204"], ["Failed", "0.4%"]]} /></>}><Chart {...at} title="Time of a route" height={180} combine="max" format={ms} formatTick={msTick} series={TIME} /></TwoSides> },
  { id: "hour-map", kind: "person", title: "Asks", waits: <HourMap waiting={7} />, there: <HourMap days={ASKED} /> },
  { id: "feed", kind: "clock", title: "What happened", waits: <Feed waiting={3} />, there: <Feed><FeedItem at="14:02" tone="bad">14 orders waiting</FeedItem><FeedItem at="13:21" tone="bad">worker-2 stopped</FeedItem><FeedItem at="13:20">Version 4.12.0</FeedItem></Feed> },
];
const PLAYED = 900;
const NEVER = { data: undefined, error: null, isFetching: true, dataUpdatedAt: 0, refetch: () => {} };
const HERE = { ...NEVER, data: "here", isFetching: false, dataUpdatedAt: NOW };

/** Waits, then its answer comes, as on a page. */
function Played({ one, turn }: { one: Moment; turn: number }) {
  const [came, setCame] = useState(turn === 0);
  useEffect(() => {
    const timer = setTimeout(() => setCame(true), PLAYED);
    return () => clearTimeout(timer);
  }, []);
  return <Answer of={came ? HERE : NEVER} waiting={one.waits}>{() => one.there}</Answer>;
}

/** The three moments of each piece: what stands before its answer, the answer coming, and what is there. */
export function Moments() {
  const [turns, setTurns] = useState<Record<string, number>>({});
  const play = (ids: string[]) => setTurns((was) => ({ ...was, ...Object.fromEntries(ids.map((id) => [id, (was[id] ?? 0) + 1])) }));
  return (
    <ChartGroup period={[NOW - 6 * HOUR, NOW]} now={NOW}>
      <Sheet>
        <Block span={4} title="Waiting" meta="from 120 ms" />
        <Block span={4} title="Arriving" meta="320 ms" actions={<Button icon="retry" onClick={() => play(MOMENTS.map(({ id }) => id))}>Play all</Button>} />
        <Block span={4} title="There" />
        {MOMENTS.flatMap((one) => [
          <Block key={`${one.id} waits`} span={4} kind={one.kind} title={one.title}><div className={css.moment} data-moment={`${one.id} waits`}>{one.waits}</div></Block>,
          <Block key={`${one.id} plays`} span={4} kind={one.kind} title={one.title} actions={<Button kind="quiet" onClick={() => play([one.id])}>Play</Button>}><div className={css.moment} data-moment={`${one.id} plays`}><Played key={turns[one.id] ?? 0} one={one} turn={turns[one.id] ?? 0} /></div></Block>,
          <Block key={`${one.id} there`} span={4} kind={one.kind} title={one.title}><div className={css.moment} data-moment={`${one.id} there`}>{one.there}</div></Block>,
        ])}
        <Block kind="service" title="Map" meta="waiting"><FlowWaits columns={[{ title: "Callers", rows: 1 }, { title: "Services", rows: 3 }, { title: "Queues", rows: 2 }, { title: "Called", rows: 3 }]} height={260} /></Block>
      </Sheet>
    </ChartGroup>
  );
}

const COUNTS = [{ value: "waits", label: "Waiting" }, { value: "there", label: "There" }] as const;
/** The heaviest dashboard there is: a hundred charts, all at once. */
export function Hundred() {
  const [shown, setShown] = useState<(typeof COUNTS)[number]["value"]>("waits");
  return (
    <ChartGroup period={[NOW - 6 * HOUR, NOW]} now={NOW}>
      <Segmented label="Hundred charts" options={COUNTS} value={shown} onChange={setShown} />
      <Sheet>{Array.from({ length: 100 }, (_, i) => <Block key={i} span={3} kind="chart" title={`Chart ${i + 1}`}><Answer of={shown === "there" ? HERE : NEVER} waiting={<Chart waiting title={`Chart ${i + 1}`} height={140} />}>{() => <Chart {...at} title={`Chart ${i + 1}`} height={140} kind={i % 3 === 2 ? "bars" : "line"} series={i % 3 === 2 ? MANY : TIME} />}</Answer></Block>)}</Sheet>
    </ChartGroup>
  );
}
