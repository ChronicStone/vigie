import { useMemo, useState } from "react";
import type { EventCompare, EventSide } from "@server/api/events.ts";
import { eventCompareFn, eventSidesFn } from "@web/fns/events.ts";
import { useFn } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { useHeld } from "@web/lib/held.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { Answer, Block, Button, type Columns, columnsOf, Crumbs, Dialog, Empty, Legend, Meter, Recorded, Table, Tabs, usePlan } from "../kit/index.ts";
import { BarName, BarTools } from "../shell/bar.tsx";
import { QueryField } from "../shell/query-field.tsx";
import css from "./compare.module.css";
import { Dots } from "./dots.tsx";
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
  const scope = useScope();
  const { seen } = useHeld(kind);
  const [asking, setAsking] = useState(false);
  const sides = useFn(eventSidesFn, { ...seen, q: withKind(kind, q ?? "") }, { refetchInterval: false, staleTime: 60_000 });
  const mine = q ?? sides.data?.[0]?.q;
  const found = useFn(eventCompareFn, { ...seen, q: withKind(kind, mine ?? ""), ...(vs !== undefined && { against: { q: withKind(kind, vs) } }) }, { enabled: mine !== undefined, refetchInterval: false, staleTime: 60_000, moves: [] });
  const known = sides.data?.find((one) => one.q === mine);
  const name = known ? nameOf(known) : mine === undefined ? "Slow" : saidOf(mine);
  const others = vs === undefined ? "Others" : saidOf(vs);
  const tabs = [...(known || mine === undefined ? [] : [{ value: mine, label: name, count: found.data?.inside }]), ...(sides.data ?? []).map((one) => ({ value: one.q, label: nameOf(one), count: one.events }))];
  const kinds = kindName(kind);
  const span = [scope.custom ? scope.from : seen.from, scope.custom ? scope.to : seen.to] as const;
  const plan = usePlan("compare", sides.data && { tabs: tabs.map(({ label }) => label) }, { tabs: ["Slow", "Failed"] });
  const none = sides.data !== undefined && mine === undefined;
  return (
    <>
      <BarName name={`Compare ${kinds.toLowerCase()}`}><Crumbs up={[{ label: kinds, render: <Go to="/logs" search={{ kind, q }} /> }]}>Compare</Crumbs></BarName>
      <BarTools><Button onClick={() => setAsking(true)}>Other groups</Button></BarTools>
      {tabs.length > 0 && mine !== undefined ? <Block title="Which ones" tabs={<Tabs label="Which ones" tabs={tabs} value={mine} onChange={(next) => step({ q: next, vs: undefined, on: undefined })} />} />
        : !none && plan.tabs.length > 0 && <Block title="Which ones" tabs={<Tabs label="Which ones" waiting tabs={plan.tabs.map((label, nth) => ({ value: String(nth), label }))} value="0" onChange={() => {}} />} />}
      {asking && <Groups first={mine ?? ""} second={vs ?? ""} onClose={() => setAsking(false)} onDone={(first, second) => { step({ q: first, vs: second, on: undefined }); setAsking(false); }} />}
      {none ? <Empty kind="chart" action={<Button onClick={() => setAsking(true)}>Choose two groups</Button>}>Nothing to compare</Empty>
        : <Answer of={mine === undefined ? { ...found, data: undefined, error: sides.error, isFetching: true } : found} waiting={<Compared name={name} others={others} kind={kind} q="" span={span} />}>{(data) => <Compared of={data} name={name} others={others} on={on} kind={kind} q={mine ?? ""} span={span} onRow={(search) => set({ on: search })} />}</Answer>}
    </>
  );
}

function Compared({ of, name, others, on, kind, q, span, onRow }: { of?: EventCompare; name: string; others: string; on?: string; kind: string; q: string; span: readonly [number, number]; onRow?: (search: string) => void }) {
  const go = useGo();
  const rows = useMemo(() => of && [...of.rows, ...of.split], [of]);
  const at = Math.max(0, rows?.findIndex(({ search }) => search === on) ?? 0);
  const row = rows?.[at];
  const narrowed = row ? [q, row.search].filter(Boolean).join(" ") : q;
  const columns = useMemo(() => columnsFor(name, others), [name, others]);
  const drawn = usePlan("compared", of && { field: of.drawn?.field ?? null }, { field: "took" });
  if (of?.few) return <Empty kind="chart" note={`${say.count(of.inside)} ${name.toLowerCase()}, ${say.count(of.others)} ${others.toLowerCase()}`}>Too few to compare</Empty>;
  const legend = [{ id: "with", label: row ? traitSaid(row) : name, field: row?.field }, { id: "others", label: others }, { id: "rest", label: `Other ${name.toLowerCase()}` }];
  return (
    <>
      {(of ? of.drawn !== null : drawn.field !== null) && (
        <Block kind="chart" title={labelOf(drawn.field ?? "")} actions={of && <Legend of={legend} />}>
          <Dots of={of?.drawn ?? undefined} bit={row ? at : null} span={span} label={`${labelOf(drawn.field ?? "")}, ${name} and ${others}`} />
        </Block>
      )}
      <Block kind="module" title="What they share" actions={row && <><Button onClick={() => go("/alerts/new", { rule: { when: { source: "log-count", where: {}, search: withKind(kind, narrowed) }, window: "10m" } })}>Alert me</Button><Button kind="primary" onClick={() => go("/logs", { kind, q: narrowed })}>{`Show ${say.count(row.has)}`}</Button></>}>
        <Table label="What they share" columns={columns} rows={rows} rowId={({ search }) => search} selected={row?.search ?? null} group={of?.rows.length && of.split.length ? (one) => (of.split.includes(one) ? "Always" : "Often") : undefined} onSelect={onRow} fit empty={of ? `Nothing in ${say.count(of.fields)} fields` : ""} />
      </Block>
    </>
  );
}

const cell = columnsOf<Row>();
/** One bar for both sides: how many of the first ones have it, and a tick where the others stand. */
function columnsFor(name: string, others: string): Columns<Row> {
  return [
    cell.accessor("field", { header: "Field", enableSorting: false, meta: { width: "minmax(150px, 1fr)", phone: "under", waits: "name" }, cell: ({ row: { original: row } }) => <span title={[row.field, ...row.with.map(({ field }) => field)].join("\n")}><Recorded name="">{row.field}</Recorded></span> }),
    cell.accessor("value", { header: "Value", enableSorting: false, meta: { width: "minmax(150px, 1fr)", phone: "minmax(0, 1fr)" }, cell: ({ row: { original: row } }) => <Recorded name={row.field}>{traitSaid(row)}</Recorded> }),
    cell.accessor((row) => row.inside - row.others, { id: "gap", header: "", enableSorting: false, meta: { width: "minmax(160px, 2fr)", phone: false, waits: "bar" }, cell: ({ row: { original: row } }) => <Meter value={row.inside} of={1} limit={row.others} bad={false} label={`${say.share(row.inside)} of ${name}, ${say.share(row.others)} of ${others}`} /> }),
    cell.accessor("inside", { header: name, enableSorting: false, meta: { width: "96px", align: "end", phone: "72px" }, cell: (share) => say.share(share.getValue()) }),
    cell.accessor("others", { header: others, enableSorting: false, meta: { width: "96px", align: "end", phone: "72px" }, cell: (share) => say.share(share.getValue()) }),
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
