import { useEffect, useState, type ReactNode } from "react";
import { Answer, Beats, Block, Button, Chart, ChartGroup, Code, columnsOf, Feed, FeedItem, Figures, FlowWaits, Hole, Ident, Jam, Measure, Meter, MiniBars, ObjectHeader, Pairs, Read, Rows, RunBars, Segmented, Sheet, StepArea, Table, Tag, Timeline, type Column, type Columns, type Figure, type Kind, type TimelineStep } from "../index.ts";
import css from "./page.module.css";
import { DATA, HOUR, MINUTE, ms, msTick, NOW, random, START, tail } from "./world.ts";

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

const MOMENTS: Moment[] = [
  { id: "figures", kind: "boards", title: "Figures", waits: <Figures waiting label="Shop" figures={FIGURES.map(({ id, label }) => ({ id, label, trend: true }))} />, there: <Figures label="Shop" figures={FIGURES} /> },
  { id: "chart", kind: "chart", title: "Response time", waits: <Chart waiting title="Response time" height={180} />, there: <Chart {...at} title="Response time" height={180} combine="max" format={ms} formatTick={msTick} series={TIME} /> },
  { id: "bars", kind: "run", title: "Jobs", waits: <Chart waiting title="Jobs" kind="bars" height={150} series={MANY} />, there: <Chart {...at} title="Jobs" kind="bars" height={150} series={MANY} /> },
  { id: "table", kind: "traces", title: "Routes", waits: <Table fit bare label="Routes" columns={ROUTES} rows={undefined} rowId={(one) => one.path} empty="" />, there: <Table fit bare label="Routes" columns={ROUTES} rows={CALLS} rowId={(one) => one.path} empty="No route" /> },
  { id: "timeline", kind: "traces", title: "Trace", waits: <Timeline waiting label="Trace" />, there: <Timeline label="Trace" steps={STEPS} whole={409} format={ms} /> },
  { id: "measure", kind: "queue", title: "Waiting orders", waits: <><Measure /><StepArea waiting /></>, there: <><Measure value={14} label="paid orders" aside="oldest 41 min" /><StepArea values={tail(DATA.waiting, 4, 60)} /></> },
  { id: "pairs", kind: "run", title: "Run", waits: <Pairs waiting={["Runs on", "Order", "Tries", "Took"]} />, there: <Pairs rows={[["Runs on", "worker-2"], ["Order", <Ident key="o">order_7781</Ident>], ["Tries", "3 of 5"], ["Took", "1.24 s"]]} /> },
  { id: "runs", kind: "clock", title: "Last runs", waits: <div className={css.mini}><MiniBars waiting={24} /></div>, there: <div className={css.mini}><MiniBars values={Array.from({ length: 24 }, (_, i) => random(i, 4))} /></div> },
  { id: "code", kind: "file", title: "Code", waits: <Code waiting={5} lang="ts" from={46} />, there: <Code lang="ts" from={46}>{LINES}</Code> },
  { id: "card", kind: "bell", title: "Card", waits: <div data-flat=""><Rows label="Channels" columns={WAY} rows={undefined} rowId={(one) => one.name} /></div>, there: <div data-flat=""><Rows label="Channels" columns={WAY} rows={WAYS} rowId={(one) => one.name} /></div> },
  { id: "object", kind: "queue", title: "Its header", waits: <ObjectHeader kind="queue" tag={<Hole w={90} />} actions={<Hole w={72} as="control" />} />, there: <ObjectHeader kind="queue" name="order.confirm.email" tag={<Tag tone="quiet">Late 12 min</Tag>} actions={<Button>Pause</Button>} /> },
  { id: "jam", kind: "queue", title: "What blocks it", waits: <Jam />, there: <Jam waiting={14} kind="worker" name="worker-2" why="silent" /> },
  { id: "beats", kind: "worker", title: "Workers", waits: <Beats waiting={2} {...PERIOD} now />, there: <Beats {...PERIOD} now rows={[{ name: "worker-1", beats: BEATS, note: "64 jobs/min" }, { name: "worker-2", beats: BEATS.map((beat, i) => (i > 30 ? null : beat)), note: "silent 41 min", bad: true }]} /> },
  { id: "took", kind: "run", title: "How long it took", waits: <RunBars waiting />, there: <RunBars format={ms} from="09:00" to="Now" runs={Array.from({ length: 24 }, (_, i) => ({ id: String(i), took: 200 + 300 * random(i, 5), bad: i === 19 }))} /> },
  { id: "feed", kind: "clock", title: "What happened", waits: <Feed waiting={3} />, there: <Feed><FeedItem at="14:02" kind="queue" bad>14 orders waiting</FeedItem><FeedItem at="13:21" kind="worker" bad>worker-2 stopped</FeedItem><FeedItem at="13:20" kind="release">Version 4.12.0</FeedItem></Feed> },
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
