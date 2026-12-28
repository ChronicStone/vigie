import type { Call, CustomerFile, Which } from "@server/api/customer.ts";
import type { CustomerRow } from "@server/api/customers.ts";
import { customerCallsFn, customerFileFn } from "@web/fns/customers.ts";
import { useFn, useScoped } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { useState } from "react";
import { asOf, Block, Button, ButtonLink, columnsOf, type Columns, type Figure, Figures, type FigureToCome, Hole, HourMap, Ident, type Kind, Parts, QuietBand, Ranks, Read, Sheet, Table, Tabs, Tag } from "../kit/index.ts";
import css from "./customers.module.css";
import { daysOf } from "./day.tsx";
import { OneThing } from "../shell/one-thing.tsx";
import { agoOf, customerTo, troubleOf } from "./words.ts";

const FIGURES: FigureToCome[] = [{ id: "requests", label: "Requests" }, { id: "refused", label: "Refused" }, { id: "answers", label: "Answers p95" }, { id: "people", label: "People" }];
function figuresOf({ of, requests, calls, p95, people, seen, isHere, now }: CustomerFile): Figure[] {
  return [
    { id: "requests", label: "Requests", value: say.count(requests) },
    { id: "refused", label: "Refused", value: say.count(calls.refused) },
    { id: "answers", label: "Answers p95", ...(p95 === null ? { value: "None" } : say.read(say.length(p95))) },
    of === "accounts" ? { id: "people", label: "People", value: say.count(people.length) } : { id: "seen", label: "Seen", value: isHere ? "Now" : seen ? agoOf(seen, now) : "Never" },
  ];
}

/** How much they ask, and at which hours of the last seven days. */
export function Habits({ of: file }: { of?: CustomerFile }) {
  const { to } = useScope();
  if (!file) return <><Figures waiting label="This customer" figures={FIGURES} /><HourMap waiting={daysOf([], to).map(({ name }) => name)} /></>;
  return <><Figures label="This customer" figures={figuresOf(file)} /><HourMap days={daysOf(file.hours, file.now)} /></>;
}

/** One customer, chosen in the list. */
export function CustomerRead({ row, now }: { row?: CustomerRow; now: number }) {
  const asked = useScoped(customerFileFn, { of: row?.of ?? "accounts", id: row?.id ?? "" }, { enabled: row !== undefined });
  const to = row && <Go to={customerTo(row)} />;
  const page = (file?: CustomerFile, known?: CustomerFile) => (
    <>
      <Block kind="person" tone={row?.trouble ? "bad" : undefined} title={row?.name ?? <Hole w={120} />} link={to} tag={row?.trouble && <Tag link={<Go to={row.trouble.to} />}>{troubleOf(row.trouble, now)}</Tag>} actions={to ? <ButtonLink render={to}>Open</ButtonLink> : <Hole w={48} as="control" />}>
        <QuietBand />
        <Habits of={file} />
      </Block>
      <Asked key={row?.id} of={file} known={known} few />
    </>
  );
  return <OneThing key={row?.id} of={asked} fn={customerFileFn} asks={{ of: row?.of ?? "accounts", id: row?.id ?? "" }} last={({ seen }) => seen ?? undefined}>{page}</OneThing>;
}

const call = columnsOf<Call>();
const CALLS: Columns<Call> = [
  call.accessor("at", { header: "At", enableSorting: false, cell: (cell) => say.at(cell.getValue(), "full").replace(",", ""), meta: { width: "124px", waits: "word" } }),
  call.accessor("route", { header: "Call", enableSorting: false, cell: ({ row: { original: { route, times } } }) => { const name = <Ident as={asOf("service")}>{route}</Ident>; return times > 1 ? <span className={css.pair}>{name}<span>{`×${say.count(times)}`}</span></span> : name; }, meta: { width: "minmax(0, 1fr)", waits: "name" } }),
  call.accessor("status", { header: "Answer", enableSorting: false, cell: (cell) => (cell.getValue() < 400 ? String(cell.getValue()) : <Read as="status">{String(cell.getValue())}</Read>), meta: { width: "66px", align: "end" } }),
  call.accessor("took", { header: "Took", enableSorting: false, cell: (cell) => say.length(cell.getValue()), meta: { width: "84px", align: "end", phone: false } }),
];
const NAMES = { writes: "Writes", reads: "Reads", refused: "Refused" } as const satisfies Record<Which, string>;
/** As many as stand beside what they come with and what for, which are as many together. */
const FEW = 8;
/** So many more each time, on their page. */
const PAGE = 50;
const NOTHING = { writes: "Nothing changed", reads: "Nothing read", refused: "Nothing refused" } as const satisfies Record<Which, string>;

/** What they asked, what with, and what for. With nothing in the period it is what is `known` of them: their last 30 days. */
export function Asked({ of: one, known, few }: { of?: CustomerFile; known?: CustomerFile; few?: boolean }) {
  const file = one ?? known;
  const over = file && !one ? "30 days" : undefined;
  const { params } = useScope();
  const go = useGo();
  const [chosen, choose] = useState<Which>();
  const [most, setMost] = useState(few ? FEW : FEW + 2);
  const which = chosen ?? (file && !file.calls.writes ? "reads" : "writes");
  const calls = useFn(customerCallsFn, { ...params, ...(over && file && { from: file.start, to: file.now }), of: file?.of ?? "accounts", id: file?.id ?? "", which }, { enabled: file !== undefined });
  const more = (calls.data?.length ?? 0) - most;
  const tabs = (["writes", "reads", "refused"] as const).map((value) => ({ value, label: NAMES[value], count: file?.calls[value] }));
  return (
    <Sheet fills>
      <Block span={8} kind="service" title="What they asked" meta={over} footer={!few && more > 0 && <Button onClick={() => setMost(most + PAGE)}>{`${say.count(more)} more`}</Button>} tabs={<Tabs label="What they asked" waiting={!file} value={which} onChange={choose} tabs={tabs} />}>
        <Table label="What they asked" of={calls} fit columns={CALLS} rows={calls.data?.slice(0, most)} rowId={({ id }) => id} onOpen={(id) => { const one = calls.data?.find((each) => each.id === id); if (one) go(one.to); }} empty={NOTHING[which]} />
      </Block>
      <Parts span={4}>
        <Most over={over} title="Comes with" kind="browser" awaits={3} rows={file?.comes} />
        <Most over={over} title="Asks for" kind="traces" awaits={5} rows={file?.asks.slice(0, (few ? FEW : FEW + 2) - Math.max(1, file.comes.length))} />
      </Parts>
    </Sheet>
  );
}
const COUNT = [{ label: "Requests", width: 56 }];
function Most({ title, kind, awaits, rows, over }: { over?: string; title: string; kind: Kind; awaits: number; rows?: readonly { name: string; n: number }[] }) {
  return <Block kind={kind} title={title} meta={over}><Ranks label={title} awaits={awaits} heads={COUNT} rows={rows?.map(({ name, n }) => ({ id: name, name, share: n, figures: [say.count(n)] }))} /></Block>;
}
