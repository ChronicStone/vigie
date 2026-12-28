import { useMemo, useState } from "react";
import type { EventCompare, EventSide } from "@server/api/events.ts";
import { eventCompareFn, eventRowsFn, eventSidesFn } from "@web/fns/events.ts";
import { useFn, useScoped } from "@web/lib/api.ts";
import { Go, useGo, useStep } from "@web/lib/go.tsx";
import { useHeld } from "@web/lib/held.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { shortRelease } from "../../../server/lib/short-release.ts";
import { Answer, Block, Button, ChartGroup, type Columns, columnsOf, Crumbs, Dialog, type Dotted, Hole, Ident, Legend, Meter, Parts, Percent, Recorded, Scatter, Sheet, Table, Tabs, usePlan, Within } from "../kit/index.ts";
import { BarName } from "../shell/bar.tsx";
import { since } from "../shell/nothing.tsx";
import { QueryField } from "../shell/query-field.tsx";
import css from "./compare.module.css";
import { amount, isTime, kindName, labelOf, noneOf, saysOf, traitSaid, withKind } from "./words.ts";

type Row = EventCompare["rows"][number];
type Asked = { q?: string; vs?: string; on?: string };
const nameOf = ({ field, op, value }: Pick<EventSide, "field" | "op" | "value">) => (op === "is" ? saysOf(field, value) : isTime(field) ? "Slow" : `Over ${amount(field, Number(value))}`);
/** What a search asks, in few words, for a group that Vigie did not think of. */
function saidOf(q: string) {
  const [, field, sign, value] = /^([\w.-]+)(>=|<=|=|:|>|<)"?([^"\s]+)"?$/.exec(q.trim()) ?? [];
  if (!field || !sign || !value) return q.length > 24 ? "Found" : q;
  return sign === "=" || sign === ":" ? saysOf(field, value) : `${labelOf(field)} ${sign} ${amount(field, Number(value))}`;
}

const [MINUTE, HALF, DAY] = [60_000, 30 * 60_000, 86_400_000];
type Span = ReturnType<typeof useHeld>["seen"];
/** What there is to compare in a period, and the two sides that are asked for, or the first there are. */
function useCompared(seen: Span, { kind, q, vs }: Asked & { kind: string }, enabled = true) {
  const once = { refetchInterval: false, staleTime: 60_000 } as const;
  const sides = useFn(eventSidesFn, { ...seen, q: withKind(kind, q ?? "") }, { ...once, enabled });
  const mine = q ?? sides.data?.[0]?.q;
  const found = useFn(eventCompareFn, { ...seen, q: withKind(kind, mine ?? ""), ...(vs !== undefined && { against: { q: withKind(kind, vs) } }) }, { ...once, enabled: enabled && mine !== undefined, moves: [] });
  const isNone = q === undefined ? sides.data?.length === 0 : found.data !== undefined && found.data.inside + found.data.others === 0;
  return { sides, mine, found, isNone };
}
/** Nothing in this period: when the last one was, and what the day that ends with the period says, or the day of the last one. */
function useBack(seen: Span, asks: Asked & { kind: string }, isNone: boolean) {
  const [now] = useState(() => Date.now());
  const month = { from: now - 30 * DAY, to: now };
  const newest = useScoped(eventRowsFn, { q: withKind(asks.kind, ""), columns: [], limit: 1, ...month }, { enabled: isNone, refetchInterval: false, staleTime: Infinity });
  const last = newest.data?.rows[0]?.t;
  const to = last && (last < seen.to - DAY || last > seen.to) ? last + MINUTE : seen.to;
  // A minute less: the last good answer of a page is looked for by its length, and this is never one of a period.
  const day = { ...seen, from: to - DAY + MINUTE, to };
  const was = useCompared(day, asks, isNone && last !== undefined);
  return { last, day, was, isHere: last !== undefined && last >= seen.from && last <= seen.to, isLooking: isNone && [newest, was.sides, was.found].some(({ isLoading }) => isLoading) };
}

/** What the slow ones share that the others do not: each of them a dot, then the fields, the widest gap first. */
export function CompareEvents({ kind, q, vs, on, step, set }: Asked & { kind: string; step: (patch: Asked) => void; set: (patch: Asked) => void }) {
  const go = useGo();
  const zoom = useStep();
  const scope = useScope();
  const { seen } = useHeld(kind);
  const [asking, setAsking] = useState(false);
  const asks = { kind, q, vs };
  const here = useCompared(seen, asks);
  const back = useBack(seen, asks, here.isNone);
  const isPast = here.isNone && back.was.found.data !== undefined && !back.was.isNone;
  const { sides, mine, found } = isPast ? back.was : here;
  const known = sides.data?.find((one) => one.q === mine);
  const name = known ? nameOf(known) : mine === undefined ? "Slow" : saidOf(mine);
  const tabs = [...(known || mine === undefined ? [] : [{ value: mine, label: name, count: found.data?.inside }]), ...(sides.data ?? []).map((one) => ({ value: one.q, label: nameOf(one), count: one.events }))];
  const kinds = kindName(kind);
  const asked = [scope.custom ? scope.from : seen.from, scope.custom ? scope.to : seen.to] as const;
  const period = isPast ? [back.day.from, back.day.to] as const : asked;
  const plan = usePlan("compare", sides.data && { tabs: tabs.map(({ label }) => label) }, { tabs: ["Slow", "Failed"] });
  const isWaiting = back.isLooking || (mine === undefined && !here.isNone);
  const others = vs === undefined ? "Others" : saidOf(vs);
  const of = isWaiting ? undefined : found.data;
  /** Why there is nothing to say of them now. */
  const none = isWaiting ? undefined
    : here.isNone && !back.isHere ? { says: noneOf(kind), note: back.last && `Last one ${since(back.last)}`, way: back.last && <Button onClick={() => zoom({ range: undefined, from: back.last! - HALF, to: back.last! + HALF })}>{`Go to ${since(back.last)}`}</Button> }
    : here.isNone ? { says: "Too few to compare" }
    : of?.few ? { says: "Too few to compare", note: `${say.count(of.inside)} ${name.toLowerCase()}, ${say.count(of.others)} ${others.toLowerCase()}` } : undefined;
  const rows = of && [...of.rows, ...of.split];
  const at = Math.max(0, rows?.findIndex(({ search }) => search === on) ?? 0);
  const row = rows?.[at];
  const columns = columnsFor(name, others);
  const narrowed = [mine, row?.search].filter(Boolean).join(" ");
  return (
    <>
      <BarName name={`Compare ${kinds.toLowerCase()}`}><Crumbs up={[{ label: kinds, render: <Go to="/logs" search={{ kind, q }} /> }]}>Compare</Crumbs></BarName>
      {asking && <Groups first={mine ?? ""} second={vs ?? ""} onClose={() => setAsking(false)} onDone={(first, second) => { step({ q: first, vs: second, on: undefined }); setAsking(false); }} />}
      <Sheet fills><Parts>
        <Block fills title="Groups" actions={<Button onClick={() => setAsking(true)}>Other groups</Button>} tabs={isWaiting ? <Tabs label="Groups" waiting tabs={plan.tabs.map((label, nth) => ({ value: String(nth), label }))} value="0" onChange={() => {}} /> : <Tabs label="Groups" tabs={tabs.length ? tabs : [{ value: "", label: "Slow", count: 0 }]} value={mine ?? ""} onChange={(next) => step({ q: next || undefined, vs: undefined, on: undefined })} />}>
          {mine === undefined && !isWaiting ? <Drawn of={null} period={period} now={!scope.custom} />
            : <Answer of={{ ...found, data: of, error: sides.error ?? found.error }} waiting={<Drawn period={period} />}>{(data) => <Drawn of={data} {...{ name, others, period, row, at }} framed={isPast ? asked : undefined} over={isPast ? `${scope.custom ? "" : "last "}24 h` : undefined} now={!scope.custom && period[1] === asked[1]} />}</Answer>}
        </Block>
        <Block title={none?.says ?? "What they share"} meta={none?.note || undefined} actions={none ? none.way : row && <><Button onClick={() => go("/alerts/new", { rule: { when: { source: "log-count", where: {}, search: withKind(kind, narrowed) }, window: "10m" } })}>Alert me</Button><Button kind="primary" onClick={() => go("/logs", { kind, q: narrowed })}>{`Show ${say.count(row.has)}`}</Button></>}>
          {(!none || rows?.length) && <Table label="What they share" bars of={{ ...found, data: of }} columns={columns} rows={rows} rowId={({ search }) => search} selected={row?.search ?? null} group={of?.rows.length && of.split.length ? (one) => (of.split.includes(one) ? "Always" : "Often") : undefined} onSelect={(search) => set({ on: search })} fit first={3} empty={of ? `Nothing in ${say.count(of.fields)} fields` : ""} />}
        </Block>
      </Parts></Sheet>
    </>
  );
}

/** Whether an event has what a line of the table says. */
const has = (bits: number, nth: number) => Math.floor(bits / 2 ** nth) % 2 === 1;
/** Each of them where it stands: those that carry the line that is on, the others that were asked for, and all the rest. */
function Drawn({ of, name = "", others = "", row, at = 0, period, framed, over, now }: { /** null: there is none. */ of?: EventCompare | null; name?: string; others?: string; row?: Row; at?: number; period: readonly [number, number]; framed?: readonly [number, number]; /** How long it is, where it is not the period that was asked. */ over?: string; now?: boolean }) {
  const dots = useMemo(() => of?.drawn?.dots.map(([t, value, asked, bits]): Dotted => [t, value, asked && row && has(bits, at) ? 2 : asked]), [of, row, at]);
  const releases = useMemo(() => of?.drawn?.releases.map(({ t, version }) => ({ at: t, label: shortRelease(version) })), [of]);
  const many = row?.has ?? 0;
  const legend = !of || of.few ? [] : [...(row ? [{ id: "with", label: `${row.field} ${traitSaid(row)}`, says: say.count(many) }] : []), { id: "other", label: row ? `Other ${name.toLowerCase()}` : name, as: "other" as const, says: say.count(of.inside - many) }, { id: "rest", label: others, as: "rest" as const, says: say.count(of.others) }];
  const { field, told } = usePlan("compared", of ? { field: of.drawn?.field ?? null, told: legend.map(({ label }) => label) } : undefined, { field: "took", told: ["Slow", "Other slow", "Others"] });
  if (field === null) return null;
  return (
    <ChartGroup period={period} events={releases} now={now ? period[1] : undefined}>
      <Within title={[labelOf(field), over].filter(Boolean).join(", ")} actions={of === undefined ? <Legend of={told.map((label) => ({ id: label, label, as: "rest" as const, says: <Hole w={32} /> }))} /> : legend.length > 0 && <Legend of={legend} />}>
        <Scatter title={of ? `${labelOf(field)}, ${name} and ${others}` : labelOf(field)} dots={dots} limit={of?.drawn?.limit ?? undefined} format={(value) => amount(field, value)} framed={framed} waiting={of === undefined} />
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
