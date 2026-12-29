import { useState } from "react";
import { Bar, Block, Button, ButtonLink, Chart, ChartGroup, Code, columnsOf, Field, Figures, IconButton, Ident, Measure, ObjectHeader, Segmented, Split, Squares, Table, Tag, TwoLines, type Columns, type Figure } from "../index.ts";
import css from "./page.module.css";
import { DATA, MINUTE, NOW, random, REFUSED, START, tail } from "./world.ts";

/** A page about one thing, made only of kit pieces: what the drawing of a queue looks like once built. */
const WHO = ["Hôtel des Trois Écluses", "Café Sirocco", "Ferme de la Vallée Haute", "Claire Vasseur", "Théâtre des Deux Rives", "Atelier Brun", "Nils Aubert", "Ottavia Greco", "Librairie du Quai", "Jonas Weber", "Garage Morvan", "Maison Lenoir & Filles", "Studio Plume", "Imani Okafor"];
type Mail = { id: string; who: string; tries: number; next: number; waited: number };
const MAILS = Array.from({ length: 212 }, (_, i): Mail => ({ id: `mail_${4300 + Math.round(random(i, 3) * 5000)}_${i}`, who: WHO[i % WHO.length]!, tries: 3, next: 20 + Math.round(random(i, 8) * 90), waited: 28 - i * 0.13 }));
const mail = columnsOf<Mail>();
const COLUMNS: Columns<Mail> = [
  mail.accessor("id", { header: "Run", enableSorting: false, cell: (cell) => <Ident>{cell.getValue().replace(/_\d+$/, "")}</Ident>, meta: { width: "116px" } }),
  mail.accessor("who", { header: "Customer", enableSorting: false, meta: { width: "minmax(150px, 1fr)" } }),
  mail.accessor("tries", { header: "Tries", enableSorting: false, cell: (cell) => <Squares isSaid of={Array.from({ length: 5 }, (_, i) => (i < cell.getValue() ? "bad" : "off"))} says={`${cell.getValue()} of 5`} />, meta: { width: "140px", phone: false } }),
  mail.accessor("next", { header: "Next try", cell: (cell) => `in ${cell.getValue()} s`, meta: { width: "110px", align: "end", phone: false } }),
  mail.accessor("waited", { header: "Waiting", cell: (cell) => `${cell.getValue().toFixed(1)} min`, meta: { width: "110px", align: "end" } }),
];
const waits = columnsOf<{ id: string; waiting: number }>();
const QUEUES = ["order.confirm.email", "invoice.send", "parcel.label", "stock.sync"].map((id, i) => ({ id, waiting: [212, 14, 3, 0][i]! }));
const NARROW: Columns<(typeof QUEUES)[number]> = [waits.accessor("id", { header: "Queue", cell: ({ row: { original: { id, waiting } } }) => <TwoLines name={<Ident>{id}</Ident>} figure="28 min" bad={waiting > 100} under={`${waiting} waiting`} aside={waiting > 0 && <Squares of={Array.from({ length: Math.min(18, waiting) }, () => (waiting > 100 ? "bad" : "held"))} says={`${waiting} waiting`} />} />, meta: { width: "minmax(0, 1fr)", waits: "pair" } })];
/** A list that chooses what is read beside it. */
export function Led() {
  const [chosen, choose] = useState<string>();
  const read = chosen ?? QUEUES[0]!.id;
  return (
    <div className={css.split}>
      <Split label="Queues" open={chosen !== undefined} lead={<Block list title="Queues"><Table label="Queues" bare pair columns={NARROW} rows={QUEUES} rowId={({ id }) => id} selected={read} onSelect={choose} empty="No queue" /></Block>}>
        <Block kind="queue" title={read} actions={chosen && <Button onClick={() => choose(undefined)}>Close</Button>}><Measure value={QUEUES.find(({ id }) => id === read)!.waiting} label="waiting" /></Block>
      </Split>
    </div>
  );
}
const upTo = (values: readonly (number | null)[], share: number) => tail(values, 2, 48).map((value, i) => (i < 48 * share ? value : 0));
const FIGURES: Figure[] = [
  { id: "waiting", label: "Waiting", value: "212", note: "+7.6 a minute", tone: "bad", trend: tail(DATA.refusedMails, 1.2, 48) },
  { id: "running", label: "Running", value: "0", note: "of 8 slots", trend: upTo(DATA.jobs, 0.7) },
  { id: "failed", label: "Failed for good", value: "49", note: "+49", tone: "bad", trend: tail(DATA.refusedMails, 0.8, 48) },
  { id: "finished", label: "Finished", value: "5,729", note: "-12%", trend: tail(DATA.jobs, 2, 48) },
];
const asked = DATA.requests.map((_, i) => { const at = START + i * MINUTE; return at < REFUSED ? 13 + Math.round(random(i, 2) * 5) : 34 + Math.round(random(i, 2) * 6); });
const refused = asked.map((value) => Math.max(0, value - 20));

export function Queue() {
  const [figure, setFigure] = useState("waiting");
  const [order, setOrder] = useState("waited");
  const [row, setRow] = useState<string | null>(MAILS[0]!.id);
  const [open, setOpen] = useState(false);
  return (
    <>
      <ObjectHeader kind="queue" tone="bad" name="order.confirm.email" tag={<Tag>Refused by Postwing, 28 min</Tag>} menu={<IconButton icon="more" label="More" />} actions={<><Button>Slow down to 20/min</Button><Button kind="primary">Hold the queue</Button></>}
        facts={<Figures label="This queue" figures={FIGURES} value={figure} onChange={setFigure} />} />
      <div className={css.split}>
        <Split
          label="Around this queue"
          open={open}
          onClose={() => setOpen(false)}
          rail={
            <>
              <Block kind="provider" tone="bad" title="Postwing" tag={<Tag>429</Tag>} actions={<ButtonLink render={<a href="#provider" />}>Open</ButtonLink>}>
                <Measure value={37} label="asked a minute" aside="20 allowed" />
                <ChartGroup period={[NOW - 38 * MINUTE, NOW]} now={NOW}>
                  <Chart title="Asked a minute" kind="bars" start={START} step={MINUTE} height={140} limit={{ value: 20, label: "" }} series={[{ id: "sent", label: "Sent", tone: 1, values: asked }, { id: "refused", label: "Refused", tone: "bad", values: refused }]} />
                </ChartGroup>
              </Block>
              <Block kind="run" title="Last answer" actions={<span>14:42:51</span>}><Code lang="json">{'{\n  "error": "rate_limited",\n  "limit": 20,\n  "window": "1m"\n}'}</Code></Block>
              <Block kind="release" title="Since release 8d1e07" actions={<ButtonLink render={<a href="#diff" />}>Diff</ButtonLink>}><Code lang="ts" diff>{"-batch(mails, { perMinute: 18 })\n+batch(mails, { perMinute: 60 })"}</Code></Block>
            </>
          }
        >
          <Block list title="Runs waiting">
            <Bar end={<Segmented label="Order" options={[{ value: "waited", label: "Oldest" }, { value: "next", label: "Next try" }]} value={order} onChange={setOrder} />}>
              <Field label="Find a run, a customer, an e-mail" hideLabel icon="search" type="search" placeholder="Find a run, a customer, an e-mail" shortcut="/" />
            </Bar>
            <Table key={order} label="Runs waiting" columns={COLUMNS} rows={MAILS} rowId={(one) => one.id} selected={row} onSelect={(id) => { setRow(id); setOpen(true); }} defaultSort={{ column: order, desc: order === "waited" }} empty="Nothing waits here." />
          </Block>
        </Split>
      </div>
    </>
  );
}
