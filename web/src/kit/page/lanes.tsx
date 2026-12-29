import { useState } from "react";
import * as say from "../../lib/say.ts";
import { type FieldDeeds, type FieldGroup, type Frame, type TimePart, Bar, BeatLine, Block, BrokeAt, Button, Chip, Code, columnsOf, Field, FieldRows, FieldRowsToCome, Figures, Hole, IconButton, Level, LogLine, Lines, Line, Narrow, Narrowed, ObjectHeader, Pairs, Parts, placesOf, Reached, type ReachedStep, type Stage, Stages, stagesOf, Read, Segmented, Select, Sheet, Stack, Table, Tabs, Tag, Ticks, TimeLanes, Timeline, TimeSplit, usePicks, type Columns, type Tick, type TimelineStep } from "../index.ts";
import css from "./page.module.css";
import { ms, random } from "./world.ts";

const LONG = "/v1/organisations/:organisationId/warehouses/:warehouseId/reservations/:reservationId/adjustments";

const DAYS = [220, 31, 170, 0, 4, 0, 1_003];
const WAITING: readonly ReachedStep[] = [
  { id: "paid", label: "Order paid", kind: "service", code: "orders.pay", reached: 1_428, unit: "finished", half: { value: "97", unit: "ms" }, passed: DAYS },
  { id: "sent", label: "Sent to the accounts of the shop", kind: "provider", code: "accounting.invoice.send-to-the-accounts", reached: 409, unit: "of 431", half: { value: "532", unit: "ms" }, passed: DAYS.toReversed(), held: { waiting: 22, failed: 0, why: "Shop not linked to its accounts", since: "56 d", bad: true } },
  { id: "packed", label: "Packed", kind: "queue", code: "parcels.pack", reached: 356, unit: "of 12,360", half: { value: "594", unit: "ms" }, passed: [40, 60, 51, 48, 70, 63, 24], held: { waiting: 12_000, failed: 4, why: "last failure 13:01", bad: true } },
  { id: "told", label: "Customer told", kind: "mail", code: "orders.told", reached: 351, unit: "of 354", passed: [40, 60, 51, 48, 70, 60, 22], held: { waiting: 3, failed: 0 } },
  { id: "shipped", label: "Shipped", kind: "queue", code: "parcels.ship", reached: 0, unit: "finished", passed: [0, 0, 0, 0, 0, 0, 0] },
];
type Log = { id: string; day: string; at: string; level: string; service: string; says: string };
const SAID = ["POST /v1/orders/:id/checkout answered 500 in 409 ms", "Paynest refused the charge of order_7862: card_declined", "Cart cart_19f2 was priced again: 3 lines, 148.20 EUR", "Slow query: select from warehouse_reservation_adjustments took 1.2 s, 44 times in this request", "Job order.confirm.email started, try 2 of 5"];
const LOGS = Array.from({ length: 10_000 }, (_, i): Log => ({ id: `${i}`, day: i < 9 ? "28 Dec" : "27 Dec", at: `14:${String(59 - (Math.floor(i / 60) % 60)).padStart(2, "0")}:${String(59 - (i % 60)).padStart(2, "0")}`, level: i % 23 === 5 ? "error" : i % 7 === 3 ? "warn" : i % 5 === 2 ? "debug" : "info", service: ["api", "orders-worker", "storefront"][i % 3]!, says: SAID[(i * 7) % SAID.length]! }));
/** The fields of an event, as many and as long as the worst has. */
const EVENT: readonly FieldGroup[] = [
  { name: "Order", of: [["order.total", "148.20"], ["order.units", "3118"], ["order.warehouse.reservation.adjustments", LONG], ["order.isGift", "true"], ["order.note", "It was tried again and refused. ".repeat(12).trim()]] },
  { name: "Customer", of: [["user.id", "usr_8f21"]] },
  { name: "Database", of: [["db.queries", "47"], ["db.repeatedStatement", 'SELECT "amount" FROM "price" WHERE "product_id" = $1 AND "list_id" = $2 ORDER BY "valid_from" DESC LIMIT 1']] },
  { name: "App", of: [["version", "9c41f2ab"], ["host", "api-1"], ["requestId", "req_f56bee3a34ab"]] },
];
const nothing = () => {};
const DEEDS: FieldDeeds = { onOnly: nothing, onWithout: nothing, onCopy: nothing, pageOf: (name) => (name === "user.id" ? nothing : undefined), isOn: (name) => name === "order.isGift" };
const SPENT: TimePart[] = [{ name: "Database", kind: "database", ms: 36_400, what: "3,204 queries, 3,118 the same" }, { name: "Compagnie des entrepôts frigorifiques", kind: "provider", ms: 30_900, what: "1 call, failed", bad: true }, { name: "Cache", kind: "cache", ms: 12, what: "2 calls" }, { name: "Own code", kind: "code", ms: 880 }];
const FRAMES: Frame[] = [{ fn: "request", file: "node_modules/@acme/http/client.js", line: 88, own: false }, { fn: "ApplyPartialRefundAdjustmentToWarehouseReservationService.confirm", file: "packages/warehouse/src/reservations/adjustments/apply-partial-refund-adjustment.service.ts", line: 142, own: true }, { fn: "OrdersService.confirm", file: "src/orders/orders.service.ts", line: 42, own: true }];
const BROKE = { from: 141, hit: 142, text: "    const line = order.lines.find((one) => one.id === adjustment.lineId);\n    if (!line.reservation) throw new ReservationGone(adjustment.lineId, order.id);\n    return line.reservation.release(adjustment.units);" };
const log = columnsOf<Log>();
const LINES: Columns<Log> = [
  log.accessor("at", { header: "At", cell: (cell) => <Read>{cell.getValue()}</Read>, meta: { width: "96px", phone: "96px", waits: "word" } }),
  log.accessor("level", { header: "Level", cell: (cell) => <Level>{cell.getValue()}</Level>, meta: { width: "64px", phone: false } }),
  log.accessor("service", { header: "Service", cell: (cell) => <Read>{cell.getValue()}</Read>, meta: { width: "132px", phone: false } }),
  log.accessor("says", { header: "Line", cell: (cell) => <LogLine>{cell.getValue()}</LogLine>, meta: { width: "minmax(200px, 1fr)", phone: "minmax(0, 1fr)", waits: "name" } }),
];

type Run = { id: string; job: string; day: string; took: number; held: boolean };
const RUNS = Array.from({ length: 24 }, (_, i): Run => ({ id: `order_${7862 - i}`, job: ["order.confirm.email", "customer.loyalty.points.recalculate.after.a.partial.refund", "invoice.send"][i % 3]!, day: i < 5 ? "Today" : i < 12 ? "Yesterday" : "22 Dec", took: ((i * 791) % 900) / 10, held: i % 6 === 4 }));
const run = columnsOf<Run>();
const COLUMNS: Columns<Run> = [
  run.accessor("job", { header: "Job", enableSorting: false, meta: { width: "minmax(140px, 1fr)" } }),
  run.accessor("id", { header: "Run", enableSorting: false, meta: { width: "120px", phone: false } }),
  run.accessor("took", { header: "Took", cell: (cell) => `${cell.getValue().toFixed(1)} s`, meta: { width: "96px", align: "end" } }),
];
const isFree = (one: Run) => !one.held;

const M = 60_000;
/** Five tries of one run on the same clock: who did them, what was answered, and the one that is planned. */
const TRIES: TimelineStep[] = [
  { id: "1", name: "Try 1", by: "worker-1", start: 0, took: 1.2 * M, bad: true, note: "429", figure: "1 min 12 s" },
  { id: "2", name: "Try 2", by: "worker-2", start: 6 * M, took: 0.6 * M, bad: true, note: "429", figure: "36 s" },
  { id: "3", name: "Try 3", by: "orders-worker-7f9c4d8b6-x2k9p", start: 14 * M, took: 0.02 * M, bad: true, note: "timeout", figure: "1.2 s" },
  { id: "4", name: "Try 4", start: 27 * M, took: 0, planned: true, figure: "in 6 min" },
  { id: "worker", name: "worker-2", kind: "worker", start: 0, took: 0, to: { is: "worker", name: "worker-2" }, lane: <BeatLine bad beats={Array.from({ length: 48 }, (_, i) => (i > 34 ? null : random(i, 9)))} />, bad: true, note: "silent", figure: "9 min" },
];
/** One call: a statement that was run 44 times, a limit, what is usual. */
const STEPS: TimelineStep[] = [
  { id: "1", name: "GET session:8f2c1d:cart", kind: "cache", as: "cache", start: 2, took: 3, figure: "3 ms" },
  { id: "2", name: "select warehouse_reservation_adjustments", kind: "database", as: "database", start: 12, took: 310, marks: Array.from({ length: 44 }, (_, i) => [12 + i * 7, 4 + (i % 3)] as const), note: "44 ×", figure: "310 ms", bad: true, usual: 40 },
  { id: "3", name: "Paynest createCharge", kind: "provider", as: "provider", start: 330, took: 213, figure: "213 ms", usual: 190, limit: { at: 160, label: "160 ms" } },
  { id: "4", name: "insert orders", kind: "database", as: "database", start: 550, took: 38, figure: "38 ms", limit: { at: 900, label: "900 ms" } },
  { id: "5", name: "order.confirm.email", kind: "queue", as: "queue", start: 598, took: 6, figure: "6 ms" },
];
/** A call that waited for four things: one of them again and again, and one that refused. */
const bar = (step: string, at: number, took: number, name = "", more: object = {}) => ({ step, at, took, spent: took, name, times: 1, bad: false, longest: false, ...more });
const WAITED = {
  lasted: 604, more: 3,
  lanes: [
    { id: "db", kind: "database", name: "Postgres", times: 45, took: 238, bad: false, bars: Array.from({ length: 44 }, (_, i) => bar(`q${i}`, 12 + i * 7, 4 + (i % 3))).concat(bar("insert", 550, 38, "INSERT orders")) },
    { id: "pay", kind: "provider", name: "Paynest", times: 2, took: 213, bad: true, bars: [bar("quote", 330, 80, "quote", { bad: true }), bar("charge", 411, 132, "createCharge", { longest: true })] },
    { id: "own", kind: "code", name: "api", times: 0, took: 148, bad: false, bars: [bar("own", 0, 12), bar("own2", 320, 10), bar("own3", 588, 16)] },
    { id: "cache", kind: "cache", name: "Redis", times: 1, took: 3, bad: false, bars: [bar("get", 2, 3, "GET session:8f2c1d:cart")] },
  ],
} as const;
/** What one order goes through: one given up, one stuck, one that was not needed, and the longest name. */
const STAGES: readonly Stage[] = [
  { id: "paid", name: "Paid", state: "done", figure: "659 ms" }, { id: "receipt", name: "Receipt", state: "failed", bad: true, figure: "3 tries" }, { id: "gift", name: "Gift note", state: "skipped", figure: "Not needed" },
  { id: "reserve", name: "Reserved in the warehouse of the shop", state: "held", bad: true, figure: "1 h 23 min" }, { id: "pack", name: "Packed", state: "now", figure: "12 s" }, { id: "label", name: "Label", state: "ahead", figure: "Not yet" }, { id: "tax", name: "Tax", state: "ahead", figure: "Not yet" },
];
const LEVELS: Tick[] = [{ id: "error", name: <Level>error</Level>, figure: "412", bad: true }, { id: "warn", name: <Level>warn</Level>, figure: "1,204" }, { id: "info", name: <Level>info</Level>, figure: "98,310" }, { id: "debug", name: <Level>debug</Level>, figure: "0" }];
const ROUTES: Tick[] = [{ id: "a", name: "POST /v1/orders/:id/checkout", figure: "9,310" }, { id: "b", name: `DELETE ${LONG}`, figure: "12" }];
const TALL = `TypeError: Cannot read properties of undefined (reading 'organisationId')
    at ApplyPartialRefundAdjustmentToWarehouseReservationService.confirm (packages/warehouse/src/reservations/adjustments/apply-partial-refund-adjustment.service.ts:142:18)
    at OrdersService.confirm (src/orders/orders.service.ts:42:18)
    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)`;
const FOUND = [{ text: "status", ink: "log-field" }, { text: ">=", ink: "log-quiet" }, { text: "500", ink: "log-number" }, { text: " " }, { text: "route", ink: "log-field" }, { text: ":", ink: "log-quiet" }, { text: LONG, ink: "log-string" }] as const;
const FACTS = ["http.response.status_code", "http.route", "account.id", "order.lines"];
const NOTE = "Find out why POST /v1/orders/:id/checkout answers 500 since 2.31.0, and what to do about it. Read the issue f1c9 of https://vigie.comptoir-lune.example first, then the trace 4bf92f3577b34da6a3ce929d0e0e4736: it has the 44 statements.";
const CASES = [{ value: "there", label: "There" }, { value: "waits", label: "Waiting" }] as const;

/** Lanes, ticks, dense lines, picked rows, and headers whose names are long: each there, and waiting. */
export function Lanes() {
  const [shown, setShown] = useState<(typeof CASES)[number]["value"]>("there");
  const [picked, setPicked] = useState("3");
  const [on, setOn] = useState<readonly string[]>(["error"]);
  const [only, setOnly] = useState<string>();
  const [page, setPage] = useState("overview");
  const [shut, setShut] = useState<ReadonlySet<string>>(new Set(["App"]));
  const [line, setLine] = useState<string>();
  const picks = usePicks<Run>({ list: "runs", rows: RUNS, rowId: (one) => one.id, able: isFree });
  const [stage, setStage] = useState("receipt");
  const waiting = shown === "waits";
  const tick = (id: string) => setOn((now) => (now.includes(id) ? now.filter((one) => one !== id) : [...now, id]));
  return (
    <>
      <ObjectHeader kind="issue" tone="bad" name={waiting ? undefined : `TypeError: Cannot read properties of undefined (reading 'organisationId') in applyPartialRefundAdjustment`} tag={waiting ? <Hole w={90} as="tag" /> : <Tag tone="bad">Open 41 min</Tag>} actions={waiting ? <><Hole w={96} as="control" /><Hole w={72} as="control" /></> : <><Button kind="primary">Resolve</Button><Button>Give to</Button></>}>{waiting ? undefined : "412 times, 38 customers, since 2.31.0"}</ObjectHeader>
      <ObjectHeader kind="service" name={waiting ? undefined : `DELETE ${LONG}`} actions={waiting ? <Hole w={96} as="control" /> : <Button>Alert me</Button>}
        facts={<Figures label="A call" {...(waiting ? { waiting: true, figures: ["Calls", "p95", "Fails", "Time lost"].map((label) => ({ id: label, label })) } : { figures: [{ id: "Calls", label: "Calls", value: "9,310", note: "+3%" }, { id: "p95", label: "p95", value: "409", unit: "ms", note: "usually 210 ms" }, { id: "Fails", label: "Fails", value: "4.8", unit: "%", note: "since 2.31.0" }, { id: "Time lost", label: "Time lost", value: "1 h 26 min" }] })} />}
        tabs={<Tabs label="Of this call" waiting={waiting} tabs={[{ value: "overview", label: "Overview" }, { value: "times", label: "Occurrences", count: 9310 }, { value: "activity", label: "Activity" }, { value: "record", label: "JSON" }]} value={page} onChange={setPage} />} />
      <Block list title="Lines found"><Bar end={<><Segmented label="Shown" options={CASES} value={shown} onChange={setShown} /><Button>Alert me</Button></>}>
        <Field label="Find a line" hideLabel icon="search" shortcut="/" placeholder="Find a line" written={FOUND} value={FOUND.map(({ text }) => text).join("")} found="139 of 2,400" readOnly />
        <Select label="Service" hideLabel options={[{ value: "all", label: "Every service" }]} value="all" onChange={() => {}} />
        <Chip onRemove={() => {}}>4.12.0</Chip><Chip of="route.pattern" onRemove={() => {}}>/v1/orders/:id/checkout</Chip>
      </Bar></Block>
      <Sheet>
        <Block span={6} kind="run" title="Tries" meta="3 of 5">{waiting ? <Timeline waiting label="Tries" /> : <Timeline label="Tries" steps={TRIES} whole={30 * M} format={say.length} hours={{ from: "14:02", to: "14:32", now: { at: 21 * M } }} picked={picked} onPick={setPicked} />}</Block>
        <Block span={6} kind="steps" title="Steps">{waiting ? <Timeline waiting label="Steps" /> : <Timeline label="Steps" steps={STEPS} whole={604} format={ms} hours={{ from: "0", to: "604 ms" }} more="3 shorter steps" />}</Block>
        <Block span={4} kind="steps" title="In a rail">{waiting ? <Timeline waiting label="In a rail" /> : <Timeline label="In a rail" steps={STEPS} whole={604} format={ms} more="3 shorter steps" />}</Block>
        <Block span={8} kind="queue" title={picks.picked.size ? `${picks.picked.size} picked` : "By day, and picked"} actions={picks.picked.size > 0 && <Button kind="quiet" onClick={picks.clear}>Clear</Button>}>
          <Table label="Picked runs" fit picks={picks} columns={COLUMNS} rows={waiting ? undefined : RUNS.slice(0, 14)} rowId={(one) => one.id} group={(one) => one.day} onOpen={() => {}} actions={(one) => <IconButton kind="quiet" icon="more" label={`More for ${one.id}`} />} empty="No run" />
        </Block>
        <Block span={6} kind="logs" title="Fields" meta={only}>{waiting ? <Pairs waiting={FACTS} onPress={setOnly} /> : <Pairs onPress={setOnly} rows={[["http.response.status_code", <Read key="status" as="status">500</Read>], ["http.route", LONG], ["account.id", "acc_8f21", { is: "account", id: "acc_8f21", name: "acc_8f21" }], ["order.lines", "3"]]} />}</Block>
        <Block span={6} kind="run" title="Last runs">{waiting ? <Lines label="Last runs" waiting /> : <Lines label="Last runs"><Line name="order_7862" note="Manufacture d'instruments de précision" figure="14:32" onPress={() => {}} /><Line name="order_7861" figure="14:31" onPress={() => {}} /><Line name="order_7860" note="Hôtel des Trois Écluses" figure="14:09" onPress={() => {}} /></Lines>}</Block>
        <Block kind="steps" title="Orders on their way"><Reached ends={["21 Dec", "27 Dec"]} label="Orders on their way" steps={waiting ? undefined : WAITING} waiting={placesOf(WAITING)} /></Block>
        <Block kind="steps" title="From the first to the others"><Reached as="fan" ends={["21 Dec", "27 Dec"]} label="From the first to the others" picked="told" onPick={() => {}} steps={waiting ? undefined : WAITING} waiting={placesOf(WAITING)} /></Block>
        <Block kind="service" title="POST /v1/orders/:id/checkout">{waiting ? <TimeLanes waiting label="One request" /> : <TimeLanes label="One request" of={WAITED} format={ms} many={(n) => `${n} calls`} open={() => ({ to: "/kit" })} about={<><small>Slowest</small>22:58:17<Read as="status">200</Read></>} />}</Block>
        <Parts>{waiting ? <Stages waiting={stagesOf(STAGES)} label="One order" /> : <Stages label="One order" steps={STAGES} picked={stage} onPick={setStage} />}</Parts>
        <Block span={6} kind="steps" title="Time of a trace"><TimeSplit waiting={waiting} parts={waiting ? undefined : SPENT} /></Block>
        <Block span={6} title="Where it broke" kind="issue"><BrokeAt frames={waiting ? undefined : FRAMES} code={waiting ? undefined : BROKE} onCopy={() => {}} /></Block>
        <Block span={4} kind="steps" title="In a rail"><Reached as="rows" ends={["21 Dec", "27 Dec"]} label="Orders in a rail" steps={waiting ? undefined : WAITING} waiting={placesOf(WAITING)} /></Block>
        <Block span={7} kind="issue" title="Stack of the longest names"><Stack>{TALL}</Stack></Block>
        <Block span={5} kind="agent" title="For an agent"><Code lang="text">{NOTE}</Code></Block>
      </Sheet>
      <div className={css.narrowed}><Narrowed by={<Narrow label="Show only">
          <Ticks title="Level" on={on} onPress={tick} {...(waiting ? { waiting: true } : { rows: LEVELS })} />
          <Ticks title="Route" on={on} onPress={tick} more={12} {...(waiting ? { waiting: true } : { rows: ROUTES })} />
          <Ticks title="Event" {...(waiting ? { waiting: true } : { rows: [{ id: "cart", name: "cart.paid", figure: "394" }, { id: "render", name: "ssr.render", figure: "12,004" }] })} />
        </Narrow>}>
        <Block list title="Log lines">
          <Table label="Log lines" dense columns={LINES} rows={waiting ? undefined : LOGS} rowId={(one) => one.id} selected={line} onOpen={setLine} dayOf={(one) => one.day} isBad={(one) => one.level === "error" || (one.level === "warn" && "warn")} empty="No line" />
        </Block>
      </Narrowed></div>
      <Sheet>
        <Block span={6} kind="logs" title="What a line holds">{waiting ? <FieldRowsToCome groups={EVENT.map(({ name, of }) => ({ name, of: of.map(([field]) => field) }))} /> : <FieldRows groups={EVENT} folded={shut} onFold={(name) => setShut(new Set(shut.has(name) ? [] : [name]))} {...DEEDS} />}</Block>
      </Sheet>
    </>
  );
}
