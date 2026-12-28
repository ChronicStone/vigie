import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { AlertRow } from "@server/api/alerts.ts";
import { alertListFn } from "@web/fns/alerts.ts";
import { useAddress } from "@web/lib/address.ts";
import { CHECKED, useFn } from "@web/lib/api.ts";
import { count } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { END, GROUPS, limitSaid, nowSaid } from "../alerts/against.ts";
import { alertFor, Rail, RailWaits } from "../alerts/rail.tsx";
import { Watches } from "../alerts/watches.tsx";
import { titleOver } from "../alerts/words.ts";
import { Amount, Block, ButtonLink, type Columns, columnsOf, Empty, Field, Hole, Ident, Meter, Read, Split, Table, Tabs, Titled, Unmatched } from "../kit/index.ts";
import { BarTools } from "../shell/bar.tsx";
import { Go, useGo } from "../shell/go.tsx";
import { useTyped } from "../shell/typed.ts";

const KINDS = { value: "Over a value", kept: "Kept over time", each: "In each request", address: "Addresses" } as const;
type Kind = keyof typeof KINDS;
const KIND = Object.keys(KINDS) as [Kind, ...Kind[]];

const search = z.object({
  q: z.string().optional().catch(undefined),
  /** Only those with this kind of limit. */
  of: z.enum(KIND).optional().catch(undefined),
  /** The alert in the rail. */
  at: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/alerts/")({ validateSearch: search, staticData: { tools: [] }, component: AlertsPage });

const row = columnsOf<AlertRow>();
/** It fires or would: its bar and its figure say so. */
const isPast = ({ stands }: AlertRow) => stands === "firing" || stands === "untold";
const COLUMNS: Columns<AlertRow> = [
  row.accessor("name", { header: "Alert", enableSorting: false, cell: ({ row: { original } }) => <Titled kind={original.kind} bad={isPast(original)} title={<span title={original.name}><Read>{titleOver(original.name, original.only)}</Read></span>}>{original.mono ? <Ident>{original.only}</Ident> : <span>{original.only}</span>}</Titled>, meta: { width: "minmax(226px, 1fr)", phone: "minmax(0, 1fr)", waits: "pair" } }),
  row.display({ id: "limit", header: "Limit", cell: ({ row: { original } }) => limitSaid(original.against), meta: { width: "98px", align: "end", phone: false } }),
  row.display({ id: "now", header: "Now", cell: ({ row: { original } }) => <NowIs of={original} />, meta: { width: "104px", phone: "88px", align: "end" } }),
  row.display({ id: "against", header: "", cell: ({ row: { original } }) => <Against of={original} />, meta: { width: "minmax(66px, 0.3fr)", phone: "72px", waits: "bar" } }),
];

/** One that was just written is looked at within seconds: its place waits, and nothing says that there is none. */
function NowIs({ of }: { of: AlertRow }) {
  if (of.against.why === "waiting") return <Hole w={40} />;
  return <Amount>{nowSaid(of.against)}</Amount>;
}
function Against({ of: { against, stands, name } }: { of: AlertRow }) {
  if (against.why === "waiting") return <Hole w="100%" as="bar" />;
  const limit = limitSaid(against);
  return <Meter value={against.spent ?? 0} of={END} limit={1} bad={stands === "firing" || stands === "untold"} label={`${name}: ${nowSaid(against)}${limit && `, limit ${limit}`}`} />;
}

function AlertsPage() {
  const { at: { q = "", of, at }, step, set } = useAddress(Route);
  const go = useGo();
  const [text, setText] = useTyped(q);
  const wanted = useDeferredValue(text.trim().toLowerCase());
  const [open, setOpen] = useState(false);
  const asked = useFn(alertListFn, undefined, { refetchInterval: ({ state }) => (state.data?.some(({ against }) => against.why === "waiting") ? 1500 : CHECKED) });
  const found = useMemo(() => asked.data?.filter(({ name, only, measure }) => `${name} ${only} ${measure}`.toLowerCase().includes(wanted)), [asked.data, wanted]);
  const rows = useMemo(() => (of ? found?.filter(({ sort }) => sort === of) : found), [found, of]);
  const here = rows?.find(({ id }) => id === at) ?? rows?.[0];
  const groups = useMemo(() => {
    const each = Map.groupBy(rows ?? [], ({ stands }) => stands);
    return ({ stands }: AlertRow) => `${GROUPS[stands]} ${count(each.get(stands)?.length ?? 0)}`;
  }, [rows]);
  const kinds = [{ value: "all" as const, label: "All", count: found?.length }, ...KIND.map((value) => ({ value, label: KINDS[value], count: found?.filter(({ sort }) => sort === value).length }))];
  const add = <ButtonLink kind="primary" render={<Go to="/alerts/new" />}>New alert</ButtonLink>;
  const clear = () => { setText(""); step({ of: undefined, q: undefined }); };
  return (
    <>
      <BarTools><Watches />{add}</BarTools>
      <Split label="This alert" open={open && here !== undefined} onClose={() => setOpen(false)} rail={here ? <Rail row={here} isChosen={at !== undefined} /> : rows || asked.error ? null : <RailWaits isChosen={at !== undefined} />}>
        <Block list title="Alerts" tabs={<Tabs<Kind | "all"> label="Which alerts" waiting={!found && !asked.error} tabs={kinds} value={of ?? "all"} onChange={(next) => step({ of: next === "all" ? undefined : next, at: undefined })} />} actions={<Field label="Find an alert" hideLabel icon="search" type="search" placeholder="Find an alert" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />}>
          <Table
            of={asked}
            pair
            label="Alerts"
            columns={COLUMNS}
            rows={rows}
            rowId={(one) => one.id}
            selected={here?.id}
            onSelect={(id) => { set({ at: id }); setOpen(true); }}
            onOpen={(id) => { const one = rows?.find((each) => each.id === id); const { to, search } = one?.untold ? alertFor(id, one.name) : toOf({ is: "alert", id }); go(to, search); }}
            group={groups}
            empty={wanted || of ? <Unmatched text={text.trim() || undefined} onClear={clear} /> : <Empty kind="bell" action={add}>Nothing is watched yet</Empty>}
          />
        </Block>
      </Split>
    </>
  );
}
