import { useState } from "react";
import { Block, Cell, Chart, ChartGroup, columnsOf, Field, LimitMark, Line, Lines, Menu, MenuItem, Meter, Named, Order, Question, QuestionPart, Row, Segmented, Sheet, StepArea, Strip, Switch, Table, Tabs, type Columns } from "../index.ts";
import * as say from "../../lib/say.ts";
import { MINUTE, START } from "./world.ts";

const STEP = 12 * MINUTE;
const NAMES = [["Checkout fails", 5, 14.3], ["Labels print the first time they are asked for", 15, 15.5], ["Payments are stored", 5, 4.6], ["Memory runs out", 512, 132], ["Shop answers", 2, 0], ["A route that failed fifty times over its limit", 1, 50]] as const;
type One = { name: string; limit: number; value: number };
const row = columnsOf<One>();
const COLUMNS: Columns<One> = [
  row.accessor("name", { header: "Alert", cell: ({ row: { original: { name, value, limit } } }) => <Named kind="bell" bad={value > limit}>{name}</Named>, meta: { width: "minmax(180px, 1fr)", phone: "minmax(130px, 1fr)" } }),
  row.accessor("limit", { header: "Limit", cell: ({ getValue }) => say.count(getValue()), meta: { width: "76px", align: "end", phone: false } }),
  row.accessor("value", { header: "Now", cell: ({ getValue }) => say.count(getValue()), meta: { width: "76px", align: "end" } }),
  row.display({ id: "how", header: "", cell: ({ row: { original } }) => <Meter aligned label={original.name} value={original.value} limit={original.limit} />, meta: { width: "160px", phone: "104px", waits: "bar" } }),
];
const KINDS = [["value", "Over or under a value"], ["kept", "Kept over time"], ["each", "In each request"], ["usual", "Unlike usual"]] as const;
const FAILS = Array.from({ length: 120 }, (_, i) => (i > 34 && i < 40 ? 11 + (i % 3) : i > 68 && i < 73 ? 9.4 : i > 114 ? 13.6 : 1 + ((i * 7) % 5) / 4));
const WRONG = [[35, 40], [69, 73], [115, 120]].map(([from, to]) => [START + from! * STEP, START + to! * STEP] as const);
const VISITS = [
  { id: "1", said: "Camille Roy", after: "Error", parts: [30, 48, 88, 42, 60].map((size, i) => ({ id: `${i}`, size, is: i === 4 ? "bad" as const : undefined })) },
  { id: "2", said: "Someone", after: "Paid", parts: [18, 30, 32, 50, 41, 55].map((size, i) => ({ id: `${i}`, size, is: i === 5 ? "end" as const : undefined })) },
  { id: "3", said: "Someone who read everything there is", after: "", parts: Array.from({ length: 60 }, (_, i) => ({ id: `${i}`, size: 8 + ((i * 13) % 40) })) },
  { id: "4", said: "Someone", after: "", parts: [{ id: "0", size: 2 }] },
];

/** What an alert is made of: what it asks, how close it is, the line a hand pulls; and what stands in an order of its own. */
export function Limits() {
  const [which, setWhich] = useState("all");
  const [kind, setKind] = useState<string>("value");
  const [limit, setLimit] = useState(5);
  const [way, setWay] = useState("over");
  const [parts, setParts] = useState(["Checkout", "Payments", "An e-mail with a name that goes on for longer than its row", "Search"]);
  const cuts = [{ value: "all", label: "All", count: 25 }, { value: "value", label: "Over a value", count: 12 }, { value: "kept", label: "Kept over time", count: 5 }, { value: "each", label: "In each request", count: 4 }, { value: "http", label: "Addresses", count: 1204 }];
  return (
    <>
      <Block title="Which" tabs={<Tabs label="Which" tabs={cuts} value={which} onChange={setWhich} />} />
      <Block title="Which, to come" tabs={<Tabs label="Which, to come" waiting tabs={cuts} value={which} onChange={setWhich} />} />
      <Question
        layout="line"
        show={{ id: "fails", label: "Requests that fail", groups: [{ label: "", items: [{ id: "fails", label: "Requests that fail" }] }], onChange: () => {} }}
        only={{ chosen: { route: "POST /orders/:id/checkout" }, found: [], isLooking: false, onSearch: () => {}, onChange: () => {} }}
        by={{ id: undefined, parts: [], onChange: () => {} }}
        against={null}
      >
        <QuestionPart label="Limit" value={`${way === "over" ? "Over" : "Under"} ${say.count(limit)}%`}>
          <Row label="When"><Segmented label="When" options={[{ value: "over", label: "Over" }, { value: "under", label: "Under" }]} value={way} onChange={setWay} /></Row>
          <Row label="Value"><Field label="Value" hideLabel unit="%" value={String(limit)} onValueChange={(next: string) => setLimit(Number(next) || 0)} /></Row>
        </QuestionPart>
        <Menu trigger={<Cell label="For" value="5 min" />}>{["1 min", "5 min", "15 min"].map((one) => <MenuItem key={one} onSelect={() => {}}>{one}</MenuItem>)}</Menu>
        <Menu trigger={<Cell label="Then" value="#shop-ops, T3 Code" />}><MenuItem onSelect={() => {}}>#shop-ops</MenuItem></Menu>
      </Question>
      <Sheet>
        <ChartGroup period={[START, START + 24 * 60 * MINUTE]} events={[]}><Block span={8} kind="chart" title="Last 30 days"><Chart title="Requests that fail" quiet start={START} step={STEP} height={300} series={[{ id: "fails", label: "Fails", tone: 1, values: FAILS, fill: true }]} format={(value) => `${say.count(value)}%`} limit={{ value: limit, label: `${say.count(limit)}%`, onMove: setLimit }} wrong={WRONG} /></Block></ChartGroup>
        <Block span={4} kind="find" title="Limit"><Lines label="Kinds of limit">{KINDS.map(([id, label], nth) => <Line key={id} nth={nth} name={<><LimitMark kind={id} isOn={id === kind} /><span>{label}</span></>} isOn={id === kind} onPress={() => setKind(id)} />)}</Lines></Block>
        <Block span={7} kind="bell" title="How close"><Table label="How close" fit columns={COLUMNS} rows={NAMES.map(([name, max, value]) => ({ name, limit: max, value }))} rowId={({ name }) => name} empty="" /></Block>
        <Block span={5} kind="steps" title="In this order"><Order label="Parts" items={parts} idOf={(one) => one} nameOf={(one) => one} onOrder={setParts}>{(one) => <><span>{one}</span><Switch hideLabel on onChange={() => {}}>{one}</Switch></>}</Order></Block>
        <Block span={7} kind="person" title="Visits"><Lines label="Visits">{VISITS.map(({ id, said, after, parts: all }) => <Line key={id} name={said} state={<Strip parts={all} says={`${all.length} pages`} after={after && <span>{after}</span>} />} />)}</Lines></Block>
        <Block span={5} kind="chart" title="Taken in the hand"><Lines label="Metrics"><Line name="Requests" state={<StepArea values={FAILS} height={16} />} figure="1,204" onHold={() => {}} onPress={() => {}} /><Line name="Response time" isHeld figure="194 ms" onHold={() => {}} onPress={() => {}} /></Lines></Block>
      </Sheet>
    </>
  );
}
