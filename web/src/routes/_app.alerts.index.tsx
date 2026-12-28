import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { AlertRow } from "@server/api/alerts.ts";
import { alertListFn } from "@web/fns/alerts.ts";
import { useAddress } from "@web/lib/address.ts";
import { CHECKED, useFn } from "@web/lib/api.ts";
import { toOf } from "@web/lib/subject.ts";
import { GROUPS, HEADS } from "../alerts/against.ts";
import { alertFor, Rail, RailWaits } from "../alerts/rail.tsx";
import { STANDING } from "../alerts/standing.tsx";
import { Watches } from "../alerts/watches.tsx";
import { Bar, Block, ButtonLink, Empty, Field, Split, Table, Tabs, Unmatched } from "../kit/index.ts";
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

const groupOf = ({ stands }: AlertRow) => GROUPS[stands];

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
  const kinds = [{ value: "all" as const, label: "All", count: found?.length }, ...KIND.map((value) => ({ value, label: KINDS[value], count: found?.filter(({ sort }) => sort === value).length }))];
  const add = <ButtonLink kind="primary" render={<Go to="/alerts/new" />}>New alert</ButtonLink>;
  const page = (shown: AlertRow[] | undefined) => (
    <Split label="This alert" open={open && here !== undefined} onClose={() => setOpen(false)} rail={here && shown ? <Rail row={here} isChosen={at !== undefined} /> : shown || asked.error ? null : <RailWaits isChosen={at !== undefined} />}>
      <Block list title="Alerts" tabs={<Tabs<Kind | "all"> label="Which alerts" waiting={!shown && !asked.error} tabs={kinds} value={of ?? "all"} onChange={(next) => step({ of: next === "all" ? undefined : next, at: undefined })} />}>
        <Bar><Field label="Find an alert" hideLabel icon="search" type="search" placeholder="Find an alert" shortcut="/" value={text} onValueChange={(next: string) => setText(next)} /></Bar>
        <Table
          of={asked}
          bare
          pair
          label="Alerts"
          columns={STANDING}
          rows={shown}
          rowId={(one) => one.id}
          selected={here?.id}
          onSelect={(id) => { set({ at: id }); setOpen(true); }}
          onOpen={(id) => { const one = rows?.find((each) => each.id === id); const { to, search } = one?.untold ? alertFor(id, one.name) : toOf({ is: "alert", id }); go(to, search); }}
          group={groupOf}
          heads={HEADS}
          empty={<Unmatched text={text.trim() || undefined} onClear={clear} />}
        />
      </Block>
    </Split>
  );
  const clear = () => { setText(""); step({ of: undefined, q: undefined }); };
  return (
    <>
      <BarTools><Watches />{add}</BarTools>
      {asked.data?.length === 0 ? <Empty kind="bell" behind={page(undefined)}>Nothing is watched yet</Empty> : page(rows)}
    </>
  );
}
