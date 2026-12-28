import { useMemo, useState } from "react";
import type { EventCompare, EventSide } from "@server/api/events.ts";
import { eventCompareFn, eventSidesFn } from "@web/fns/events.ts";
import { useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { useHeld } from "@web/lib/held.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { shortRelease } from "../../../server/lib/short-release.ts";
import { Answer, Block, Button, ChartGroup, type Columns, columnsOf, Crumbs, Dialog, type Dotted, Empty, Ident, Legend, Meter, Parts, Percent, Recorded, Scatter, Sheet, Table, Tabs, usePlan, Within } from "../kit/index.ts";
import { BarName } from "../shell/bar.tsx";
import { QueryField } from "../shell/query-field.tsx";
import css from "./compare.module.css";
import { withKind } from "./list.tsx";
import { amount, isTime, kindName, labelOf, saysOf, traitSaid } from "./words.ts";

type Row = EventCompare["rows"][number];
type Asked = { q?: string; vs?: string; on?: string };
const nameOf = ({ field, op, value }: Pick<EventSide, "field" | "op" | "value">) => (op === "is" ? saysOf(field, value) : isTime(field) ? "Slow" : `Over ${amount(field, Number(value))}`);
/** What a search asks, in few words, for a group that Vigie did not think of. */
function saidOf(q: string) {
  const [, field, sign, value] = /^([\w.-]+)(>=|<=|=|:|>|<)"?([^"\s]+)"?$/.exec(q.trim()) ?? [];
  if (!field || !sign || !value) return q.length > 24 ? "Found" : q;
  return sign === "=" || sign === ":" ? saysOf(field, value) : `${labelOf(field)} ${sign} ${amount(field, Number(value))}`;
}

/** What the slow ones share that the others do not: each of them a dot, then the fields, the widest gap first. */
export function CompareEvents({ kind, q, vs, on, step, set }: Asked & { kind: string; step: (patch: Asked) => void; set: (patch: Asked) => void }) {
  const go = useGo();
  const scope = useScope();
  const { seen } = useHeld(kind);
  const [asking, setAsking] = useState(false);
  const sides = useFn(eventSidesFn, { ...seen, q: withKind(kind, q ?? "") }, { refetchInterval: false, staleTime: 60_000 });
  const mine = q ?? sides.data?.[0]?.q;
  const found = useFn(eventCompareFn, { ...seen, q: withKind(kind, mine ?? ""), ...(vs !== undefined && { against: { q: withKind(kind, vs) } }) }, { enabled: mine !== undefined, refetchInterval: false, staleTime: 60_000, moves: [] });
  const known = sides.data?.find((one) => one.q === mine);
  const name = known ? nameOf(known) : mine === undefined ? "Slow" : saidOf(mine);
  const tabs = [...(known || mine === undefined ? [] : [{ value: mine, label: name, count: found.data?.inside }]), ...(sides.data ?? []).map((one) => ({ value: one.q, label: nameOf(one), count: one.events }))];
  const kinds = kindName(kind);
  const period = [scope.custom ? scope.from : seen.from, scope.custom ? scope.to : seen.to] as const;
  const plan = usePlan("compare", sides.data && { tabs: tabs.map(({ label }) => label) }, { tabs: ["Slow", "Failed"] });
  const none = sides.data !== undefined && mine === undefined;
  const asked = mine === undefined ? { ...found, data: undefined, error: sides.error, isFetching: true } : found;
  const others = vs === undefined ? "Others" : saidOf(vs);
  const of = found.data;
  const rows = useMemo(() => of && [...of.rows, ...of.split], [of]);
  const at = Math.max(0, rows?.findIndex(({ search }) => search === on) ?? 0);
  const row = rows?.[at];
  const columns = useMemo(() => columnsFor(name, others), [name, others]);
  const narrowed = [mine, row?.search].filter(Boolean).join(" ");
  const choose = <Button onClick={() => setAsking(true)}>Other groups</Button>;
  return (
    <>
      <BarName name={`Compare ${kinds.toLowerCase()}`}><Crumbs up={[{ label: kinds, render: <Go to="/logs" search={{ kind, q }} /> }]}>Compare</Crumbs></BarName>
      {asking && <Groups first={mine ?? ""} second={vs ?? ""} onClose={() => setAsking(false)} onDone={(first, second) => { step({ q: first, vs: second, on: undefined }); setAsking(false); }} />}
      <Sheet fills><Parts>
        {none ? <Block kind="chart" title="Groups" actions={choose} fills><Empty>Nothing to compare</Empty></Block> : (
          <Block fills title="Groups" actions={choose} tabs={tabs.length > 0 && mine !== undefined ? <Tabs label="Groups" tabs={tabs} value={mine} onChange={(next) => step({ q: next, vs: undefined, on: undefined })} /> : <Tabs label="Groups" waiting tabs={plan.tabs.map((label, nth) => ({ value: String(nth), label }))} value="0" onChange={() => {}} />}>
            <Answer of={asked} waiting={<Drawn period={period} />}>{(data) => (data.few ? <Empty note={`${say.count(data.inside)} ${name.toLowerCase()}, ${say.count(data.others)} ${others.toLowerCase()}`}>Too few to compare</Empty> : <Drawn of={data} {...{ name, others, period, row, at }} now={!scope.custom} />)}</Answer>
          </Block>
        )}
        {!none && !of?.few && (
          <Block title="What they share" actions={row && <><Button onClick={() => go("/alerts/new", { rule: { when: { source: "log-count", where: {}, search: withKind(kind, narrowed) }, window: "10m" } })}>Alert me</Button><Button kind="primary" onClick={() => go("/logs", { kind, q: narrowed })}>{`Show ${say.count(row.has)}`}</Button></>}>
            <Table label="What they share" bars of={asked} columns={columns} rows={rows} rowId={({ search }) => search} selected={row?.search ?? null} group={of?.rows.length && of.split.length ? (one) => (of.split.includes(one) ? "Always" : "Often") : undefined} onSelect={(search) => set({ on: search })} fit empty={of ? `Nothing in ${say.count(of.fields)} fields` : ""} />
          </Block>
        )}
      </Parts></Sheet>
    </>
  );
}

/** Whether an event has what a line of the table says. */
const has = (bits: number, nth: number) => Math.floor(bits / 2 ** nth) % 2 === 1;
/** Each of them where it stands: those that carry the line that is on, the others that were asked for, and all the rest. */
function Drawn({ of, name = "", others = "", row, at = 0, period, now }: { of?: EventCompare; name?: string; others?: string; row?: Row; at?: number; period: readonly [number, number]; now?: boolean }) {
  const { field } = usePlan("compared", of && { field: of.drawn?.field ?? null }, { field: "took" });
  const dots = useMemo(() => of?.drawn?.dots.map(([t, value, asked, bits]): Dotted => [t, value, asked && row && has(bits, at) ? 2 : asked]), [of, row, at]);
  const releases = useMemo(() => of?.drawn?.releases.map(({ t, version }) => ({ at: t, label: shortRelease(version) })), [of]);
  if (field === null) return null;
  const many = row?.has ?? 0;
  const legend = of && [row && { id: "with", label: `${row.field} ${traitSaid(row)}`, says: say.count(many) }, { id: "other", label: row ? `Other ${name.toLowerCase()}` : name, as: "other" as const, says: say.count(of.inside - many) }, { id: "rest", label: others, as: "rest" as const, says: say.count(of.others) }].filter((one) => one !== undefined);
  return (
    <ChartGroup period={period} events={releases} now={now ? period[1] : undefined}>
      <Within title={labelOf(field)} actions={legend && <Legend of={legend} />}>
        <Scatter title={of ? `${labelOf(field)}, ${name} and ${others}` : labelOf(field)} dots={dots} limit={of?.drawn?.limit ?? undefined} format={(value) => amount(field, value)} waiting={!of} />
      </Within>
    </ChartGroup>
  );
}

const cell = columnsOf<Row>();
/** One bar for both sides: how many of the first ones have it, and a tick where the others stand. */
function columnsFor(name: string, others: string): Columns<Row> {
  return [
    cell.accessor("field", { header: "Field", enableSorting: false, meta: { width: "minmax(150px, 250px)", phone: "under", waits: "name", quiet: true }, cell: ({ row: { original: row } }) => <span title={[row.field, ...row.with.map(({ field }) => field)].join("\n")}><Ident as="text">{row.field}</Ident></span> }),
    cell.accessor("value", { header: "Value", enableSorting: false, meta: { width: "minmax(150px, 1fr)", phone: "minmax(0, 1fr)" }, cell: ({ row: { original: row } }) => <Recorded name={row.field}>{traitSaid(row)}</Recorded> }),
    cell.accessor((row) => row.inside - row.others, { id: "gap", header: "", enableSorting: false, meta: { width: "minmax(160px, 398px)", phone: false, waits: "bar" }, cell: ({ row: { original: row } }) => <Meter value={row.inside} of={1} limit={row.others} bad={false} label={`${say.share(row.inside)} of ${name}, ${say.share(row.others)} of ${others}`} /> }),
    cell.accessor("inside", { header: name, enableSorting: false, meta: { width: "110px", align: "end", phone: "72px" }, cell: (share) => <Percent main>{say.share(share.getValue(), "short")}</Percent> }),
    cell.accessor("others", { header: others, enableSorting: false, meta: { width: "110px", align: "end", phone: "72px", quiet: true }, cell: (share) => <Percent>{say.share(share.getValue(), "short")}</Percent> }),
  ];
}

/** Two searches of one kind. The second left empty: the rest of them. */
function Groups({ first, second, onClose, onDone }: { first: string; second: string; onClose: () => void; onDone: (first: string, second: string | undefined) => void }) {
  const [mine, setMine] = useState(first);
  const [theirs, setTheirs] = useState(second);
  const done = () => { if (mine.trim()) onDone(mine.trim(), theirs.trim() || undefined); };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }} kind="chart" title="Other groups" actions={<><Button onClick={onClose}>Cancel</Button><Button kind="primary" onClick={done}>Compare</Button></>}>
      <div className={css.two}>
        <span>One</span><QueryField label="One" hint="engine:new" value={mine} onChange={setMine} onEnter={done} />
        <span>Other</span><QueryField label="Other" hint="Others" value={theirs} onChange={setTheirs} onEnter={done} />
      </div>
    </Dialog>
  );
}
