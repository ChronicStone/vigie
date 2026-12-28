import { useState } from "react";
import { Block, Button, ChartGroup, Code, columnsOf, CopyLine, Field, Figures, FormDialog, Legend, Line, Lines, Meter, Name, None, Pad, Place, Scatter, Shares, type SharePart, Sheet, Squares, Switch, Table, Tag, ThingMenu, type Columns, type Dotted, Within } from "../index.ts";
import * as say from "../../lib/say.ts";
import type { Subject } from "../../lib/subject.ts";
import css from "./page.module.css";

const LONG = "/v1/organisations/:organisationId/warehouses/:warehouseId/reservations/:reservationId/adjustments";
/** One of each, and the longest name each one really has. */
const EACH: Subject[] = [
  { is: "route", method: "DELETE", route: LONG }, { is: "route", method: "GET", route: "/" }, { is: "job", name: "customer.loyalty.points.recalculate.after.a.partial.refund" }, { is: "worker", name: "orders-worker-7f9c4d8b6-x2k9p" }, { is: "service", name: "api" },
  { is: "provider", name: "production-eu-central-1.objects.storage.paynest.example" }, { is: "release", name: "8d1e07b2f4c6a9130e5d7788c1b2a3f4e5d60718" }, { is: "table", name: "warehouse_reservation_adjustments_2026_12" }, { is: "query", hash: "ab12", name: "SELECT warehouse_reservation_adjustments" },
  { is: "issue", id: "f1", name: "Cannot read properties of undefined (reading 'organisationId') in applyPartialRefundAdjustment" }, { is: "alert", id: "a", name: "Orders wait too long to be paid" }, { is: "account", id: "acc", name: "Manufacture d'Instruments de Précision du Haut-Doubs et Fils" }, { is: "person", id: "u", name: "Inès Rochebrune-Delacroix" }, { is: "field", field: "plan", value: "pro" },
];
const PARTS: SharePart[] = [{ id: "database", label: "Database", as: "database", value: 210 }, { id: "provider", label: "Provider", as: "provider", value: 120 }, { id: "code", label: "Code", as: "code", value: 74 }, { id: "cache", label: "Cache", as: "cache", value: 5 }];
const ROUTES: { of: Subject; parts: SharePart[]; p95: number; limit: number; usual: number; fails: number; days: ("good" | "bad" | "off" | "held")[] }[] = [
  { of: EACH[0]!, parts: PARTS, p95: 409, limit: 300, usual: 210, fails: 0.0482, days: ["good", "good", "good", "bad", "bad", "good", "held"] },
  { of: { is: "route", method: "POST", route: "/checkout" }, parts: PARTS.map((part) => ({ ...part, value: part.value / 3 })), p95: 136, limit: 300, usual: 140, fails: 0.00001, days: ["good", "good", "good", "good", "good", "good", "good"] },
  { of: { is: "route", method: "GET", route: "/health" }, parts: [], p95: 0.4, limit: 300, usual: 0.4, fails: 0, days: ["off", "off", "off", "off", "off", "off", "good"] },
  { of: { is: "route", method: "GET", route: "/export/everything" }, parts: PARTS.map((part) => ({ ...part, value: part.value * 12 })), p95: 75_000, limit: 300, usual: 41_000, fails: 1, days: ["bad", "bad", "bad", "bad", "bad", "bad", "bad"] },
];
const TOP = 409;
/** The same each time: requests of a day, and those over the limit. */
const DOTS: Dotted[] = Array.from({ length: 1200 }, (_, i) => { const took = 10 ** (0.4 + ((i * 7919) % 1000) / 300); return [i * 72_000, took, took < 900 ? 0 : i % 5 ? 2 : 1]; });
const row = columnsOf<(typeof ROUTES)[number]>();
const COLUMNS: Columns<(typeof ROUTES)[number]> = [
  row.display({ id: "name", header: "Route", cell: ({ row: { original } }) => <Name bare of={original.of} />, meta: { width: "minmax(168px, 2fr)" } }),
  row.accessor((one) => one.parts.length, { id: "spent", header: () => <Legend of={PARTS} />, enableSorting: false, cell: ({ row: { original } }) => <Shares parts={original.parts} of={TOP} format={say.length} />, meta: { width: "minmax(180px, 1.6fr)", phone: false } }),
  row.accessor("p95", { header: "p95", cell: ({ getValue }) => say.length(getValue()), meta: { width: "104px", align: "end" } }),
  row.display({ id: "limit", header: "Against its limit", cell: ({ row: { original } }) => <Meter label="p95" value={original.p95} limit={original.limit} usual={original.usual} />, meta: { width: "minmax(100px, 1fr)", phone: false } }),
  row.accessor("fails", { header: "Fails", cell: ({ getValue }) => say.share(getValue()), meta: { width: "80px", align: "end" } }),
  row.display({ id: "days", header: "7 days", cell: ({ row: { original } }) => <Squares of={original.days} says={`${original.days.filter((day) => day === "good").length} of 7 days`} />, meta: { width: "112px", phone: false } }),
];

/** A name, a line, a share, a limit: what stands in most rows of the app, with the longest and the emptiest it can hold. */
export function Things() {
  const [chosen, setChosen] = useState("1");
  const [on, setOn] = useState(true);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set(["cache"]));
  const take = (id: string) => setOff((now) => { const next = new Set(now); if (!next.delete(id)) next.add(id); return next; });
  return (
    <Sheet>
      <Block span={12} kind="service" title="Routes"><Table label="Four routes" fit columns={COLUMNS} rows={ROUTES} rowId={({ of }) => JSON.stringify(of)} actions={({ of }) => <ThingMenu of={of} />} empty="" /></Block>
      <Block span={6} kind="find" title="Names"><Lines label="Names">{EACH.map((of, i) => <Line key={i} nth={i} name={<Name of={of} />} control={<ThingMenu of={of} />} />)}</Lines></Block>
      <Block span={6} kind="issue" title="Lines, one is open">
        <Lines label="Same trouble">
          {[["1", EACH[9]!, "2 h ago", 12_345], ["2", EACH[10]!, "yesterday", 1], ["3", EACH[13]!, "", 0]].map(([id, of, note, n], i) => <Line key={i} nth={i} name={<Name plain of={of as Subject} />} note={note as string} state={i === 0 ? <Tag>Failed</Tag> : undefined} figure={say.count(n as number)} bad={i === 0} isOn={chosen === id} onPress={() => setChosen(id as string)} />)}
          <Line name="Limit" state={<Meter label="p95" value={409} limit={300} usual={210} />} figure={say.read(say.length(75_000))} />
          <Line name="Slots" state={<Squares of={[true, true, true, true, true, true, false, false]} says="6 of 8 slots" />} figure="6 of 8" />
          <Line name="Told to #shop-ops" control={<Switch hideLabel on={on} onChange={setOn}>Told to #shop-ops</Switch>} />
        </Lines>
        <Lines label="Lines to come" waiting />
      </Block>
      <Block span={12} kind="chart" title="Groups"><ChartGroup period={[0, 86_400_000]} events={[{ at: 60_000_000, label: "f60fa664" }]}><Within title="Took" actions={<Legend of={[{ id: "with", label: "POST", says: "192" }, { id: "other", label: "Other slow", as: "other", says: "48" }, { id: "rest", label: "Others", as: "rest", says: "960" }]} />}><Scatter title="Took" dots={DOTS} limit={900} format={say.length} /></Within></ChartGroup></Block>
      <Block span={6} kind="chart" title="Shares"><Pad><div className={css.stack} data-wide=""><Shares parts={PARTS.filter(({ id }) => !off.has(id))} format={say.length} /><Legend of={PARTS.map((part) => ({ ...part, says: say.length(part.value) }))} off={off} onPick={take} /><Shares parts={Array.from({ length: 12 }, (_, i) => ({ id: `${i}`, label: `Kind ${i + 1}`, value: 40 - i * 3 }))} format={String} /><Squares of={Array.from({ length: 40 }, (_, i) => i % 13 !== 4)} says="37 of 40 checks" /></div></Pad></Block>
      <Block span={6} kind="clock" title="Limits"><Pad><div className={css.stack} data-wide=""><Meter label="Far under" value={12} limit={300} /><Meter label="At its limit" value={300} limit={300} /><Meter label="Over" value={409} limit={300} usual={210} /><Meter label="Fifty times over" value={15_000} limit={300} usual={210} /><Meter label="Under a least" value={97.2} of={100} limit={99.5} under /><Meter label="Slots" value={6} of={8} /><Meter label="Nothing" value={0} of={0} /></div></Pad></Block>
    </Sheet>
  );
}

const WHY = [
  { title: "Nothing matches", node: <None one="customer" why={{ is: "narrowed", text: "manufacture d'instruments de précision", onClear: () => {} }} /> },
  { title: "Not from these services", node: <None one="run" why={{ is: "services", names: ["orders-worker"], onClear: () => {} }} /> },
  { title: "Not in this period", node: <None one="run" why={{ is: "period", last: "24 Dec, 09:07", onGo: () => {} }} /> },
  { title: "All is well", node: <None why={{ is: "calm", says: "No open issue" }} /> },
  { title: "Never", node: <None one="order" why={{ is: "never", how: <CopyLine lang="ts">{"log.set({ order: { id: order.id } })"}</CopyLine> }} /> },
  { title: "Not for me", node: <None one="customer" why={{ is: "closed", ask: "Inès Rochebrune" }} /> },
];
/** Why there is nothing, and a form: empty, refused, working. */
export function Nothings() {
  const [open, setOpen] = useState<"plain" | "refused" | "working" | null>(null);
  const [name, setName] = useState("");
  const [tried, setTried] = useState(false);
  const show = (how: typeof open) => { setName(""); setTried(false); setOpen(how); };
  return (
    <Sheet>
      {WHY.map(({ title, node }) => <Block key={title} span={4} kind="find" title={title}><Place value="block">{node}</Place></Block>)}
      <Block span={8} kind="chart" title="Figures at their worst"><Figures label="Worst" figures={[["Calls", say.count(1_234_567)], ["p95", say.length(100_020_000)], ["Fails", say.share(0.00001)], ["Spent", say.money(18_420.5, "EUR")]].map(([label, value]) => ({ id: label!, label: label!, ...say.read(value!), note: "was 4,021" }))} /></Block>
      <Block span={4} kind="key" title="A form"><Pad><div className={css.line}><Button data-form="plain" onClick={() => show("plain")}>New key</Button><Button data-form="refused" onClick={() => show("refused")}>Refused</Button><Button data-form="working" onClick={() => show("working")}>Working</Button></div></Pad></Block>
      <Block span={12} kind="file" title="A record of the longest kind"><Code lang="json">{JSON.stringify({ route: LONG, took: 100_020_000, tags: ["partial-refund", "adjustment"] }, null, 2)}</Code></Block>
      {open && <FormDialog title="New key" kind="key" save="Create key" doing={{ working: open === "working", wrong: open === "refused" ? "A key with this name exists already in Comptoir Lune" : undefined }} onClose={() => setOpen(null)} onSave={() => { setTried(true); if (name) setOpen(null); }}>
        <Field label="Name" value={name} onValueChange={setName} error={tried && !name && "Give it a name"} />
        <Field label="Ends after" defaultValue="90" unit="days" />
      </FormDialog>}
    </Sheet>
  );
}
