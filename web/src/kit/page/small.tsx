import { useState } from "react";
import { type Before, Block, Case, columnsOf, type Columns, DeedMenu, Empty, EnvironmentSwitch, Happened, Heat, ChartGroup, type Fact, Lives, LogShape, Pad, Rank, Read, RowEnd, Shade, Sheet, Sketch, type SketchOf, Table, Tag, Target, Ticker, Titled, Trend, Unmatched } from "../index.ts";
import * as say from "../../lib/say.ts";
import css from "./page.module.css";
import { HOUR, MINUTE, ms, msTick, NOW } from "./world.ts";

const UP = [3, 4, 4, 6, 5, 7, 9, 8, 12, 10, 14, 9, 8, 10, 11, 7, 6, 8, 9, 13];
const LONG = "Cannot read properties of undefined (reading 'organisationId') in applyPartialRefundAdjustment";
const LIMITS = [10, 30, 100, 300, 1000, 3000];
const CLOUD = Array.from({ length: 60 }, (_, at) => LIMITS.map((_, size) => Math.max(0, Math.round(14 * Math.exp(-((size - 2 - Math.sin(at / 9)) ** 2)) + (at > 40 && size === 5 ? 6 : 0)))).concat(0));
const REACHED = Array.from({ length: 48 }, (_, at) => (at === 20 ? null : 99.95 - (at > 34 && at < 41 ? (at - 33) * 0.6 : (at % 5) / 40)));
const SKETCHES: { name: string; of?: SketchOf; bad?: boolean }[] = [
  { name: "Steps", of: { is: "steps", values: UP, usual: 8 } }, { name: "Columns, some wrong", of: { is: "columns", values: UP, bad: UP.map((n, at) => (at > 14 ? Math.round(n / 3) : 0)) } },
  { name: "Signs of life, gone", of: { is: "signs", values: UP.map((n, at) => (at > 15 ? null : n / 14)), gone: true }, bad: true }, { name: "So few", of: { is: "moments", values: UP.map((_, at) => (at % 7 === 3 ? 1 : 0)) } },
  { name: "Calm", of: { is: "calm", many: 20 } }, { name: "Cloud", of: { is: "cloud", moments: CLOUD.slice(30), slow: 1000 } }, { name: "To come" },
];
const FACTS: Fact[] = [{ label: "Route", value: "POST /v1/orders/:id/checkout", as: "name", field: ["route", "/v1/orders/:id/checkout"] }, { label: "Status", value: "502", as: "status", field: ["status", "502"] }, { label: "Took", value: "1.24 s", note: "6 times the usual", tone: "warn" }];
const day = NOW - 24 * HOUR;
const HELD = [
  { id: "1", held: [{ name: "7f9c4d8b6-x2k9p", from: day, to: day + 9 * HOUR }, { name: "8d1e07b2f-kq41z", from: day + 9 * HOUR, to: NOW, isHere: true }] },
  { id: "2", held: [{ name: "7f9c4d8b6-m8v3t", from: day, to: day + 9 * HOUR }, { name: "8d1e07b2f-p0w7r", from: day + 9.1 * HOUR, to: NOW - 41 * MINUTE }], isGone: true },
];

interface Call { id: string; route: string; at: number; took: number }
const call = columnsOf<Call>();
const CALLS: Columns<Call> = [
  call.accessor("route", { header: "Route", cell: ({ getValue }) => <Read>{getValue()}</Read>, meta: { width: "minmax(160px, 1fr)" } }),
  call.accessor("at", { header: "Started", cell: ({ getValue }) => say.clock(getValue()), meta: { width: "84px", align: "end" } }),
  call.accessor("took", { header: "Took", cell: ({ getValue }) => say.length(getValue()), meta: { width: "84px", align: "end" } }),
  call.display({ id: "open", header: "", cell: () => <RowEnd render={<a href="#small" />}>Open trace</RowEnd>, meta: { width: "124px", align: "end", phone: false } }),
];
const LAST: Before<Call> = { says: "Before 14:43", rows: Array.from({ length: 5 }, (_, i) => ({ id: `${i}`, route: ["POST /v1/orders", "GET /v1/products/:slug", "GET /"][i % 3]!, at: NOW - (3 + i) * HOUR, took: 41 * (i + 1) ** 3 })) };

/** The smaller pieces, each at its longest and with nothing in it: a drawing as small as a stamp, a name with its rank, a goal and what missed it, and a list that has nothing in its period. */
export function Small() {
  const [env, setEnv] = useState("PRD");
  return (
    <ChartGroup period={[NOW - HOUR, NOW]}>
      <Sheet>
        {SKETCHES.map(({ name, of, bad }) => <Block key={name} span={3} title={name}><Sketch of={of} height={72} bad={bad} /></Block>)}
        <Block span={3} title="With its scale"><Sketch of={{ is: "columns", values: UP }} axis={{ start: NOW - 20 * MINUTE, step: MINUTE, isNow: true, format: say.count }} height={132} /></Block>
        <Block span={6} kind="chart" title="Spread"><div className={css.few}><Heat title="Spread" start={NOW - HOUR} step={MINUTE} limits={LIMITS} moments={CLOUD} usual={110} slow={2400} format={(value) => (value === null ? "" : ms(value))} formatTick={msTick} /></div></Block>
        <Block span={6} kind="chart" title="Spread, to come"><div className={css.few}><Heat waiting title="Spread to come" /></div></Block>
        <Block span={6} kind="bell" title="API available"><Target title="API available" start={day} step={HOUR / 2} values={REACHED} goal={99.9} isLeast sides={["Above target", "Below target"]} format={(value) => `${value.toFixed(2)}%`} most={100} isNow mark={{ at: day + 18 * HOUR, label: "Fired 08:43" }} height={260} /></Block>
        <Block span={6} kind="bell" title="To come"><Target waiting title="Limit to come" height={260} /></Block>
        <Block span={6} kind="worker" title="Workers"><Lives lives={HELD} came={[{ name: "8d1e07b2", at: day + 9 * HOUR }]} from={day} to={NOW} /></Block>
        <Block span={6} kind="worker" title="Workers, to come"><Lives lives={undefined} from={day} to={NOW} /></Block>
        <Block span={3} title="Ticker"><Ticker name="Response time, 95th of a hundred, all the routes" value="409 ms" note="+12%" values={UP} bad /></Block>
        <Block span={3} title="Ticker, no data"><Ticker name="Orders paid" says="No data" /></Block>
        <Block span={3} title="Ticker, to come"><Ticker /></Block>
        <Block span={3} title="Names"><Pad><div className={css.stack} data-wide="">
          <EnvironmentSwitch options={[{ value: "PRD", label: "Prod", isMain: true }, { value: "STG", label: "Staging", isMain: false }]} value={env} onChange={setEnv} />
          <Shade tone={1}>orders.paid</Shade><Shade tone={2} isOff>orders.refunded</Shade><Trend values={UP} /><LogShape>{"Order <num> paid by <any> in <num> ms"}</LogShape>
          <span><Rank value={1} /> <Rank value={2} /> <Rank value={3} /></span><DeedMenu to={{}} of="orders.paid" />
        </div></Pad></Block>
        <Block span={6} kind="issue" title="Issues">
          <ul className={css.cases}><Case><Titled kind="issue" bad title={LONG} tag={<Tag>New</Tag>}>receipts.email</Titled></Case><Case><Titled kind="queue" title="Card declined">POST /v1/orders</Titled></Case></ul>
        </Block>
        <Block span={6} kind="logs" title="What happened"><Happened isError says={LONG} facts={FACTS} isOn={(name) => name === "status"} onOnly={() => {}} /></Block>
        <Block list kind="traces" title="Nothing in the period"><div className={css.few}><Table label="Requests of before" low columns={CALLS} rows={[]} before={LAST} rowId={({ id }) => id} empty={<Empty note="Last one 11:43">No request in this period</Empty>} /></div></Block>
        <Block list kind="traces" title="Nothing found"><div className={css.few}><Table label="Requests found" low columns={CALLS} rows={[]} rowId={({ id }) => id} empty={<Unmatched text="zzz" onClear={() => {}} />} /></div></Block>
      </Sheet>
    </ChartGroup>
  );
}
