import { useState } from "react";
import { Beats, Block, Button, Chart, ChartGroup, columnsOf, DayHours, DayStrip, Feed, FeedItem, IconButton, Jam, Measure, Meter, MiniBars, Named, Pairs, ResetZoom, RunBars, Segmented, Sheet, StepArea, Table, Tag, Toggle, type Columns } from "../index.ts";
import { DATA, EVENTS, HOUR, MINUTE, ms, msTick, NOW, percent, random, START } from "./world.ts";

type Idle = { name: string; finished: number; failed: number; takes: string; last: string };
const IDLE: Idle[] = [["payment.capture", 931, 0, "410 ms", "8 s ago"], ["stock.reserve.release", 412, 0, "38 ms", "2 min ago"], ["loyalty.points.sync", 288, 3, "1.2 s", "4 min ago"], ["cart.abandoned.remind", 96, 0, "290 ms", "14 min ago"], ["customer.export.yearly", 0, 0, "4 min", "1 Jan"]].map(([name, finished, failed, takes, last]) => ({ name, finished, failed, takes, last }) as Idle);
const idle = columnsOf<Idle>();
const IDLES: Columns<Idle> = [
  idle.accessor("name", { header: "Queue", cell: (cell) => <Named kind="queue">{cell.getValue()}</Named>, meta: { width: "minmax(180px, 1fr)" } }),
  idle.accessor("finished", { header: "Finished", cell: ({ row }) => <span style={{ display: "flex", gap: 12, alignItems: "center" }}><span style={{ width: 32, textAlign: "end" }}>{row.original.finished}</span><MiniBars values={Array.from({ length: 24 }, (_, i) => (row.original.finished ? random(i, row.index + 3) : 0))} /></span>, meta: { width: "200px", phone: false } }),
  idle.accessor("failed", { header: "Failed for good", meta: { width: "140px", align: "end", phone: "90px" } }),
  idle.accessor("takes", { header: "Takes", enableSorting: false, meta: { width: "110px", align: "end", phone: false } }),
  idle.accessor("last", { header: "Last run", enableSorting: false, meta: { width: "120px", align: "end" } }),
];
type Schedule = { name: string; when: string; runs: number[]; missed?: number[]; next: string };
const SCHEDULES: Schedule[] = [
  { name: "parcel.pickup.book", when: "09:30, 14:30", runs: [570], missed: [870], next: "Tomorrow 09:30" },
  { name: "cart.abandoned.remind", when: "Every hour", runs: Array.from({ length: 24 }, (_, i) => i * 60), next: "15:00" },
  { name: "session.cleanup", when: "Every minute", runs: Array.from({ length: 1440 }, (_, i) => i), next: "14:44" },
  { name: "invoice.batch.send", when: "18:00", runs: [1080], next: "18:00" },
];
const schedule = columnsOf<Schedule>();
const HOURS: Columns<Schedule> = [
  schedule.accessor("name", { header: "Schedule", enableSorting: false, cell: ({ row }) => <Named kind="clock" bad={Boolean(row.original.missed)}>{row.original.name}</Named>, meta: { width: "minmax(170px, 220px)" } }),
  schedule.accessor("when", { header: "Runs", enableSorting: false, meta: { width: "120px", phone: false } }),
  schedule.display({ id: "day", header: () => <DayHours />, cell: ({ row }) => <DayStrip runs={row.original.runs} missed={row.original.missed} now={883} />, meta: { width: "minmax(200px, 1fr)", phone: false } }),
  schedule.accessor("next", { header: "Next", enableSorting: false, meta: { width: "140px", align: "end" } }),
];
const PERIODS = [{ value: "1", label: "1 h" }, { value: "6", label: "6 h" }, { value: "24", label: "24 h" }] as const;
const grown = Array.from({ length: 60 }, (_, i) => (i < 34 ? (random(i, 3) > 0.6 ? 0.08 : 0.04) : 0.04 + (i - 33) / 26));
const steady = (seed: number) => Array.from({ length: 48 }, (_, i) => 0.4 + 0.3 * Math.sin(i * 0.33 + seed * 2) + 0.2 * random(i, seed));
const working = (seed: number, until = 70) => Array.from({ length: 70 }, (_, i) => (i < until ? 0.3 + 0.7 * random(i, seed) : null));

/** A quiet application: a few lines a minute, and one that went wrong. */
const LINES = DATA.requests.map((_, i) => 4 + (i % 3) + ((i * i) % 31 < 4 ? 14 : 0));
const once = (ago: number) => LINES.map((_, i) => (LINES.length - i === ago ? 1 : 0));

/** Seven routes over one day: which one is read is the whole of it. */
const ROUTES = (["GET /v1/cart", "GET /v1/products/:id", "POST /v1/orders/:id/checkout", "GET /v1/search", "GET /v1/session", "POST /v1/payments/webhook", "GET /v1/notifications"] as const).map((label, i) => ({ id: label, label, tone: (i + 1) as 1 | 2 | 3 | 4 | 5 | 6 | 7, values: Array.from({ length: 144 }, (_, at) => 60 + 30 * (7 - i) + 45 * Math.sin(at / 19 + i) + 50 * random(at, i + 11)) }));

export function Board() {
  const [read, setRead] = useState<string | null>(null);
  const [hours, setHours] = useState<(typeof PERIODS)[number]["value"]>("6");
  const [week, setWeek] = useState(false);
  const [late, setLate] = useState("parcel.pickup.book");
  const data = { start: START, step: MINUTE };
  return (
    <ChartGroup period={[NOW - Number(hours) * HOUR, NOW]} now={NOW} events={EVENTS}>
      <Sheet>
        <Block span={6} kind="queue" tone="bad" title="parcel.label.create" link={<a href="#queue" />} tag={<Tag>Blocked 41 min</Tag>} actions={<IconButton kind="quiet" icon="more" label="More" />} footer={<><Button kind="primary">Hand over to worker-1</Button><Button>Open run 7781</Button></>}>
          <Measure value={14} label="paid orders" aside="oldest 41 min" />
          <Jam waiting={14} kind="worker" name="worker-2" why="silent" />
          <StepArea values={grown} />
        </Block>
        <Block span={6} kind="queue" title="search.product.index" link={<a href="#queue" />} meta="2 workers"><Measure value={11} label="waiting" aside="12 s" /><StepArea values={steady(1)} max={1.2} /></Block>
        <Block kind="chart" title="Requests" actions={<><ResetZoom /><Toggle on={week} onChange={setWeek}>Last week</Toggle><Segmented label="Period" options={PERIODS} value={hours} onChange={setHours} /></>}>
          <Chart {...data} title="Requests" kind="count" height={260} names series={[{ id: "all", label: "Answered", tone: 1, values: DATA.requests }, { id: "refused", label: "Refused", tone: 3, values: DATA.refused }, { id: "failed", label: "Failed", tone: "bad", values: DATA.failed }]} before={week ? { name: "Last week", values: DATA.requestsBefore } : undefined} />
        </Block>
        <Block span={6} kind="service" title="Response time">
          <Chart {...data} title="Response time" combine="max" height={200} format={ms} formatTick={msTick} series={[{ id: "p50", label: "p50", tone: 2, values: DATA.p50 }, { id: "p95", label: "p95", tone: 1, values: DATA.p95, fill: true }, { id: "p99", label: "p99", tone: 3, values: DATA.p99 }]} />
        </Block>
        <Block span={6} kind="queue" tone="bad" title="Orders waiting">
          <Chart {...data} title="Orders waiting" kind="steps" height={200} series={[{ id: "waiting", label: "Orders waiting", tone: "bad", values: DATA.waiting, fill: true }]} before={week ? { name: "Last week", values: DATA.waitingBefore } : undefined} />
        </Block>
        <Block span={12} kind="logs" title="Lines per minute"><Chart {...data} title="Lines per minute" kind="count" low height={104} series={[{ id: "all", label: "All", tone: 1, values: LINES }, { id: "warns", label: "Warn", tone: "warn", values: once(90) }, { id: "errors", label: "Error", tone: "bad", values: once(330) }]} /></Block>
        <Block span={12} kind="chart" title="Slowest 5%" meta="by route"><ChartGroup period={[NOW - 24 * HOUR, NOW]}><Chart title="Slowest 5% by route" kind="steps" combine="mean" quiet start={NOW - 24 * HOUR} step={10 * MINUTE} lead={{ id: read ?? ROUTES[0]!.id, onPoint: setRead }} height={240} format={ms} formatTick={msTick} series={ROUTES} /></ChartGroup></Block>
        <Block span={4} kind="worker" title="Processor"><Chart {...data} title="Processor" height={140} max={100} format={percent} series={[{ id: "one", label: "worker-1", tone: 1, values: DATA.cpu1 }, { id: "two", label: "worker-2", tone: 2, values: DATA.cpu2 }]} /></Block>
        <Block span={4} kind="database" title="Connections"><Chart {...data} title="Connections" height={140} limit={{ value: 100, label: "Limit 100" }} series={[{ id: "open", label: "Open", tone: 1, values: DATA.connections, fill: true }]} /></Block>
        <Block span={4} kind="service" title="Event loop delay"><Chart {...data} title="Event loop delay" height={140} combine="max" format={ms} formatTick={msTick} series={[{ id: "delay", label: "Delay", tone: 1, values: DATA.delay, fill: true }]} /></Block>
        <Block span={8} kind="worker" tone="bad" title="Cause" meta="worker-2 holds the only slot of parcel.label.create" actions={<Button kind="primary">Hand over to worker-1</Button>}>
          <Beats from={NOW - 83 * MINUTE} to={NOW} now rows={[{ name: "worker-1", beats: working(2), note: "64 jobs/min" }, { name: "worker-2", beats: working(5, 38), note: "silent 41 min", bad: true }]} />
        </Block>
        <Block span={4} kind="clock" title="Timeline">
          <Feed>
            <FeedItem at="Now" tone="bad">14 orders waiting</FeedItem>
            <FeedItem at="14:26" tone="act" detail="Tom Vidal">Restarted worker-2, still silent</FeedItem>
            <FeedItem at="14:10" tone="warn">Nobody to tell</FeedItem>
            <FeedItem at="24 Dec 13:50">Release 8d1e07</FeedItem>
          </Feed>
        </Block>
        <Block span={8} kind="clock" title="Schedules" meta={SCHEDULES.length}><Table fit tall label="Schedules" columns={HOURS} rows={SCHEDULES} rowId={(row) => row.name} selected={late} onSelect={setLate} isBad={(row) => Boolean(row.missed)} empty="No schedule yet." /></Block>
        <Block span={4} kind="run" title="Last runs" actions={<span>usually 1.8 s</span>}>
          <RunBars runs={[1.7, 1.9, 1.6, 2.1, 1.8, 1.7, 2.4, 1.8, 1.9, 1.7, 1.6, 2, 1.8, null].map((took, i) => ({ id: String(i), took }))} format={(value) => `${value.toFixed(1)} s`} from="18 Dec" to="Today" />
          <Pairs rows={[["Runs on", "worker-2"], ["Slots", <Meter key="slots" label="Slots used" value={6} of={8} />], ["Late after", "5 min"]]} />
        </Block>
        <Block title="Idle" meta={IDLE.length}><Table fit label="Idle queues" columns={IDLES} rows={IDLE} rowId={(row) => row.name} onOpen={() => {}} empty="No idle queue." /></Block>
      </Sheet>
    </ChartGroup>
  );
}
