import { type ComponentProps, Fragment, useState } from "react";
import { Answer, Bar, Block, Button, Checkbox, Chip, Code, CodeLine, columnsOf, Compared, Confirm, Dialog, Empty, Facts, Failed, Field, IconButton, Ident, Kbd, Level, Loading, LogLine, Menu, MenuItem, MenuLine, Pad, PixelIcon, Range, Read, Segmented, Select, Sheet, sqlLines, Stack, Stale, State, Switch, Table, Tag, Toggle, Tooltip, Avatar, type Asked, type ButtonKind, type Columns, type GroupHead, type Kind, type Option } from "../index.ts";
import css from "./page.module.css";
import { NOW } from "./world.ts";

const KINDS: Kind[] = ["service", "worker", "release", "queue", "run", "database", "provider", "person", "clock", "alert", "message", "file", "issue", "home", "bell", "logs", "traces", "chart", "boards", "steps", "key", "find"];
const BUTTONS: ButtonKind[] = ["primary", "secondary", "quiet"];
const WORKERS: Option<string>[] = [{ value: "all", label: "All workers", icon: "jobs" }, { value: "worker-1", label: "worker-1", icon: "worker" }, { value: "worker-2", label: "worker-2", icon: "worker" }, { value: "worker-3", label: "worker-3, stopped", icon: "worker", disabled: true }];
const RANGES = [{ value: "15m", label: "15 min", name: "Last 15 minutes" }, { value: "1h", label: "1 h", name: "Last hour", usual: true }, { value: "6h", label: "6 h", name: "Last 6 hours", usual: true }, { value: "24h", label: "24 h", name: "Last 24 hours", usual: true }, { value: "7d", label: "7 days", name: "Last 7 days" }, { value: "30d", label: "30 days", name: "Last 30 days" }];
const late = (value: string) => (/^\d+$/.test(value) ? undefined : "Use a whole number of minutes.");

export function Controls() {
  const [worker, setWorker] = useState("all");
  const [range, setRange] = useState("6h");
  const [list, setList] = useState("open");
  const [on, setOn] = useState(true);
  const [limit, setLimit] = useState("fifteen");
  return (
    <Sheet>
      <Block span={8} title="Buttons">
        <Pad>
          <div className={css.matrix}>
            {BUTTONS.map((kind) => (
              <Fragment key={kind}>
                <span>{kind}</span>
                <Button kind={kind}>Retry 14</Button>
                <Button kind={kind} data-shown="hover">Retry 14</Button>
                <Button kind={kind} data-shown="pressed">Retry 14</Button>
                <Button kind={kind} data-shown="focus">Retry 14</Button>
                <span className={css.line}><Button kind={kind} working>Retry 14</Button><Button kind={kind} disabled>Retry 14</Button><IconButton kind={kind} icon="more" label="More" /></span>
              </Fragment>
            ))}
          </div>
        </Pad>
      </Block>
      <Block span={4} title="States"><Pad><div className={css.stack}><span className={css.line}><Tag>Blocked 41 min</Tag><Tag tone="quiet">Draft</Tag></span><span className={css.line}><State tone="good">Running</State><State>Waiting</State><State tone="bad">Failed</State></span><span className={css.line}><Avatar name="Inès Roche" />Inès Roche</span><span className={css.line}>{["mod+K", "/", "R", "escape"].map((keys) => <Kbd key={keys} keys={keys} />)}</span><Chip onRemove={() => {}}>POST /checkout</Chip></div></Pad></Block>
      <Block span={4} title="Fields"><Pad><div className={css.stack} data-wide=""><Field label="Find a queue" hideLabel icon="search" placeholder="Find a queue" shortcut="/" /><Field label="Late after" value={limit} onValueChange={setLimit} unit="min" error={late(limit)} /><Field label="Order" mono defaultValue="order_7781" disabled /><Field label="Note" lines={3} placeholder="What did you try?" /></div></Pad></Block>
      <Block span={4} title="Choices"><Pad><div className={css.stack}><Select label="Worker" options={WORKERS} value={worker} onChange={setWorker} /><Segmented label="Issues" options={[{ value: "open", label: "Open", count: 7 }, { value: "new", label: "New", count: 2 }]} value={list} onChange={setList} /><Range options={RANGES} value={range} onChange={setRange} /><Toggle on={on} onChange={setOn}>Last week</Toggle></div></Pad></Block>
      <Block span={4} title="Switches"><Pad><div className={css.stack}><Switch on={on} onChange={setOn}>Tell #shop-ops</Switch><Switch on={!on} onChange={(next) => setOn(!next)}>Write to customers</Switch><Checkbox on={on} onChange={setOn}>worker-1</Checkbox><Checkbox on={false} onChange={() => {}} disabled>worker-3, stopped</Checkbox></div></Pad></Block>
      <Block span={8} title="Kinds"><Pad><div className={css.kinds}>{KINDS.map((kind) => <span key={kind} className={css.line}><PixelIcon kind={kind} />{kind}</span>)}</div></Pad></Block>
      <Floating />
    </Sheet>
  );
}

function Floating() {
  const [did, setDid] = useState("Nothing yet");
  const [asking, setAsking] = useState(false);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  return (
    <Block span={4} title="Floating" meta={did}>
      <Pad>
        <div className={css.stack}>
          <Menu trigger={<Button caret>Selection</Button>}>
            <MenuItem icon="zoom" shortcut="Z" onSelect={() => setDid("Zoomed in")}>Zoom in</MenuItem>
            <MenuItem icon="open" shortcut="enter" onSelect={() => setDid("Opened 315 events")}>Open 315 events</MenuItem>
            <MenuLine />
            <MenuItem icon="lock" disabled onSelect={() => {}}>Share outside the team</MenuItem>
            <MenuItem icon="close" onSelect={() => setAsking(true)}>Cancel run</MenuItem>
          </Menu>
          <Tooltip content={<Facts title="14:05" aside="Release 8d1e07" facts={[{ label: "p95", value: "1.84 s" }, { label: "Last week", value: "412 ms", faint: true }]} />}><Button kind="quiet">A moment on a chart</Button></Tooltip>
          <Button onClick={() => setAsking(true)}>Cancel run</Button>
          <Button onClick={() => { setName(""); setTried(false); setNaming(true); }}>Save this view</Button>
        </div>
      </Pad>
      <Confirm open={asking} onOpenChange={setAsking} title="Cancel this run?" action="Cancel run" keep="Keep it" onConfirm={() => { setAsking(false); setDid("Cancelled the run"); }}>Order 7781 stays paid and gets no label until someone retries it.</Confirm>
      <Dialog open={naming} onOpenChange={setNaming} kind="find" title="Save this view" actions={<><Button onClick={() => setNaming(false)}>Not now</Button><Button kind="primary" onClick={() => { setTried(true); if (name) { setDid(`Saved “${name}”`); setNaming(false); } }}>Save</Button></>}>
        <Field label="Name" placeholder="Labels, last hour" value={name} onValueChange={setName} error={tried && !name && "Give it a name, so others can find it."} />
      </Dialog>
    </Block>
  );
}

const CONFIRM = `  const charge = await paynest.charges.create({
    amount: cart.total,
    source: card.token, // from the browser
  })
  if (charge.status === 'declined') throw new CardDeclined(charge)
  return orders.create(cart, charge.id)`;
const STOCK = "select s.sku, s.on_hand, sum(r.qty) as reserved from stock s left join reservations r on r.sku = s.sku and r.expires_at > now() where s.sku in ($1, $2, $3) and s.shop_id = $4 group by s.sku for update";
const DECLINED = `CardDeclined: insufficient_funds
    at confirm (src/checkout/confirm.ts:50:43)
    at async postCheckout (src/routes/checkout.ts:31:18)
    at async Object.handler (node_modules/fastify/lib/handleRequest.js:137:22)
    at async process.processTicksAndRejections (node:internal/process/task_queues:105:5)`;
const ORDER = JSON.stringify({ order: 7781, customer: "c_2214", paid: true, total: 84.5, lines: [{ sku: "LAMPE-02", qty: 1 }], carrier: null }, null, 2);
const LINES = [
  ["14:41:49.212", "info", "shop-api", "POST /checkout 402 in 797 ms trace=9f31c2ab77de0142"],
  ["14:41:49.209", "error", "shop-api", "CardDeclined: insufficient_funds customer=c_2214 order=7802 amount=50.93"],
  ["14:41:48.410", "warn", "worker", "Postwing answered 429, retry in 30 s attempt=4 queue=order.confirm.email"],
  ["14:41:47.930", "debug", "worker", "invoice.send finished in 1.1 s order=7801"],
] as const;
const STEPS = [["Your code", "code"], ["Database", "database"], ["Provider", "provider"], ["Queue", "queue"], ["Cache", "cache"]] as const;

type Name = { what: string; short: string; long: string; as?: ComponentProps<typeof Ident>["as"] };
/** Every kind of name there is, as a trace or a list says it, and whole. */
const NAMES: Name[] = [
  { what: "Read", short: "GET /v1/search", long: "GET /v1/customers/:id/orders" }, { what: "Write", short: "POST checkout", long: "POST /v1/orders/:id/checkout" }, { what: "Replace", short: "PUT /v1/cart", long: "PUT /v1/carts/:id/items/:sku" }, { what: "Change", short: "PATCH /v1/account", long: "PATCH /v1/admin/products/:id/text" }, { what: "Delete", short: "DELETE /v1/cart", long: "DELETE /v1/carts/:id/items/:sku" },
  { what: "SQL", short: "select from cart_line", long: "select id, sku, quantity from cart_line where cart_id = $1 order by position limit 50", as: "sql" },
  { what: "Cache", short: "get session:*", long: "get session:8f2c1d:cart", as: "cache" },
  { what: "Call", short: "Paynest createCharge", long: "POST api.paynest.example/v2/charges", as: "address" },
  { what: "Host", short: "paynest.example", long: "api.eu-west.paynest.example" }, { what: "Address", short: "/v2/charges", long: "https://api.paynest.example/v2/charges?expand=card" },
  { what: "Job", short: "receipts.render", long: "paynest.payment.ingest" }, { what: "Queue", short: "mails", long: "order.confirm.email" }, { what: "Event", short: "cart.paid", long: "checkout.payment.declined" }, { what: "Field", short: "user.id", long: "http.response.status_code" },
  { what: "Schedule", short: "0 3 * * *", long: "*/15 8-18 * * 1-5" }, { what: "Release", short: "2.31.0", long: "2026.12.25-a41c7de" }, { what: "Commit", short: "8d1e07f", long: "8d1e07fa2b6c94e05d3718ff60a9b2c4e7d15f38" }, { what: "Trace", short: "4bf92f3577b34da6", long: "4bf92f3577b34da6a3ce929d0e0e4736" }, { what: "Id", short: "order_7862", long: "charge_3NxQ2LkdIwHu7ixY0fJ8" },
  { what: "E-mail", short: "zoe@lune.example", long: "zoe.moreau+orders@comptoir-lune.example" }, { what: "File", short: "src/cart/total.ts:13", long: "packages/api/src/checkout/confirm.ts:50:11" }, { what: "Function", short: "cart.total()", long: "    at OrdersService.confirm (src/orders/orders.service.ts:42:18)" },
  { what: "Error", short: "CardDeclined", long: "TypeError: Cannot read 'total' of undefined", as: "error" }, { what: "JSON", short: '{ "gift": true }', long: '{ "order": 7862, "country": "FR", "gift": true }' }, { what: "Shell", short: "npx @vigiejs/cli init", long: "npx @vigiejs/cli deploy --maps dist --env production", as: "bash" }, { what: "Words", short: "Zoé Moreau", long: "Orders above 500 € wait for a person" },
];
const name = columnsOf<Name>();
const NAMED: Columns<Name> = [name.accessor("what", { header: "Kind", enableSorting: false, meta: { width: "92px" } }), ...(["short", "long"] as const).map((which) => name.accessor(which, { header: which === "short" ? "Short" : "Long", enableSorting: false, cell: ({ row: { original }, getValue }) => original.what === "Words" ? <Read>{getValue()}</Read> : <Ident as={original.as}>{getValue()}</Ident>, meta: { width: which === "short" ? "minmax(180px, 2fr)" : "minmax(240px, 5fr)", phone: which === "short" ? undefined : false } }))];
const SLOW = [["POST /v1/admin/products/:id/text", 6860, "6.86 s", true], ["POST /v1/orders/:id/checkout", 409, "409 ms", false], ["GET /v1/dashboard/overview", 220, "220 ms", false], ["PATCH /v1/customers/:id", 95_000, "1 min 35 s", false]] as const;

export function Reading() {
  return (
    <Sheet>
      <Block kind="file" title="Names"><Table label="Names" fit columns={NAMED} rows={NAMES} rowId={({ what }) => what} empty="No name" /></Block>
      <Block kind="service" title="Figures that compare">{SLOW.map(([name, ms, said, bad]) => <div key={name} className={css.figure}><span data-line=""><Ident>{name}</Ident></span><Compared share={ms / 95_000} bad={bad}>{said}</Compared></div>)}</Block>
      <Block span={7} kind="file" title="src/checkout/confirm.ts"><Code lang="ts" from={46} hit={50}>{CONFIRM}</Code></Block>
      <Block span={5} kind="database" title="Statement"><Code lang="sql">{sqlLines(STOCK)}</Code></Block>
      <Block kind="logs" title="Logs">{LINES.map(([time, level, service, text]) => <div key={time} className={css.log} data-level={level}><Ident>{time}</Ident><Level>{level}</Level><Ident>{service}</Ident><LogLine>{text}</LogLine></div>)}</Block>
      <Block span={7} kind="issue" title="Stack"><Stack>{DECLINED}</Stack></Block>
      <Block span={5} kind="file" title="Payload"><Code lang="json">{ORDER}</Code></Block>
      <Block span={7} kind="release" title="Diff"><Code lang="ts" diff>{` const charge = await paynest.charges.create(input)
-if (charge.status === 'declined') throw new CardDeclined(charge)
+if (charge.status === 'declined')
+  return reply.code(402).send({ reason: charge.reason })
 return orders.create(cart, charge.id)`}</Code></Block>
      <Block span={5} kind="traces" title="Steps of a trace"><Pad><div className={css.steps}>{STEPS.map(([name, kind]) => <span key={kind} style={{ color: `var(--k-step-${kind})` }}><i /><i data-waits="" /><b>{name}</b></span>)}</div></Pad><Pad><CodeLine lang="sql">{STOCK}</CodeLine></Pad></Block>
    </Sheet>
  );
}

const asked = (part: Partial<Asked<string>>): Asked<string> => ({ data: undefined, error: null, isFetching: false, dataUpdatedAt: NOW, refetch: () => {}, ...part });
export function Waiting() {
  const [asking, setAsking] = useState(false);
  return (
    <Sheet>
      <Block span={4} kind="chart" title="Chart to come"><Loading shape="chart" /></Block>
      <Block span={4} kind="run" title="Rows to come"><Loading shape="rows" /></Block>
      <Block span={4} kind="queue" title="After 2 s"><Loading shape="measure" slow /></Block>
      <Block span={3} kind="issue" title="Nothing"><Empty>No issue is open.</Empty></Block>
      <Block span={3} kind="service" title="Nothing yet"><Empty action={<Button>Connect a service</Button>}>No service has sent anything.</Empty></Block>
      <Block span={3} kind="database" title="Refused"><Failed title="Your role cannot read statements." onRetry={() => {}} /></Block>
      <Block span={3} kind="provider" title="Unreachable"><Failed title="Vigie does not answer" onRetry={() => {}} /></Block>
      <Block span={6} kind="clock" title="The last good data"><Stale since={NOW} onRetry={() => {}} /><Empty>The figures stay, with their hour.</Empty></Block>
      <Block span={6} kind="clock" title="From one to the next" actions={<Button onClick={() => setAsking(!asking)}>{asking ? "Stop" : "Ask, and wait 10 s"}</Button>}><Answer of={asked({ isFetching: asking, data: asking ? undefined : "Answered." })} shape="chart" height={120}>{(text) => <Empty>{text}</Empty>}</Answer></Block>
    </Sheet>
  );
}

type Run = { id: string; job: string; state: "good" | "quiet" | "bad"; seconds: number; worker: string; day: string };
const JOBS = ["parcel.label.create", "order.confirm.email", "invoice.send", "payment.capture", "search.product.index", "customer.loyalty.points.recalculate.after.a.partial.refund"];
const RUNS = Array.from({ length: 10_000 }, (_, i): Run => ({ id: `order_${17_781 - i}`, job: JOBS[(i * 7) % JOBS.length]!, state: i % 9 === 3 ? "bad" : i % 5 === 1 ? "quiet" : "good", seconds: ((i * 7919) % 9000) / 100, worker: `worker-${(i % 3) + 1}`, day: i < 2000 ? "Today" : i < 6000 ? "Yesterday" : "22 Dec" }));
const WORDS = { good: "Done", quiet: "Waiting", bad: "Failed" };
const run = columnsOf<Run>();
const COLUMNS: Columns<Run> = [
  run.accessor("job", { header: "Job", cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(180px, 2fr)" } }),
  run.accessor("id", { header: "Run", enableSorting: false, cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "130px", phone: false } }),
  run.accessor("state", { header: "State", cell: ({ row }) => <State tone={row.original.state}>{WORDS[row.original.state]}</State>, meta: { width: "minmax(90px, 1fr)" } }),
  run.accessor("worker", { header: "Worker", enableSorting: false, meta: { width: "minmax(100px, 1fr)", phone: false } }),
  run.accessor("seconds", { header: "Took", cell: (cell) => `${cell.getValue().toFixed(2)} s`, meta: { width: "100px", align: "end" } }),
];
const dayOf = ({ day }: Run) => day;
const stateOf = ({ state }: Run) => WORDS[state];
const HEADS: Record<string, GroupHead> = { Failed: { tone: "bad", note: "worst 90 s" }, Waiting: { tone: "warn" }, Done: { tone: "good", isFolded: true } };
const CASES = [{ value: "many", label: "10,000 rows" }, { value: "days", label: "By day" }, { value: "states", label: "By state" }, { value: "loading", label: "Loading" }, { value: "none", label: "None" }] as const;

export function Rows() {
  const [shown, setShown] = useState<(typeof CASES)[number]["value"]>("many");
  const [selected, setSelected] = useState<string | null>(RUNS[2]!.id);
  return (
    <div className={css.rows}>
      <Bar end={<Segmented label="Rows shown" options={CASES} value={shown} onChange={setShown} />}><Field label="Find a run" hideLabel icon="search" placeholder="Find a run" /></Bar>
      <Table acts={2} label="Runs" columns={COLUMNS} rows={shown === "loading" ? undefined : shown === "none" ? [] : RUNS} rowId={(row) => row.id} selected={selected} onSelect={setSelected} group={shown === "days" ? dayOf : shown === "states" ? stateOf : undefined} heads={HEADS} share={shown === "many" ? (row) => row.seconds / 180 : undefined} actions={(row) => <><IconButton kind="quiet" icon="retry" label={`Retry ${row.id}`} /><IconButton kind="quiet" icon="more" label={`More for ${row.id}`} /></>} empty="No run in this period." />
    </div>
  );
}
