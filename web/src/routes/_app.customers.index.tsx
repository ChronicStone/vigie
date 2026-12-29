import { createFileRoute } from "@tanstack/react-router";
import { useDeferredValue, useMemo, useState } from "react";
import { customerListFn } from "@web/fns/customers.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { useOpen } from "@web/lib/go.tsx";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { typed } from "@web/lib/words.ts";
import { columnsFor } from "../customers/list.tsx";
import { CustomerRead } from "../customers/read.tsx";
import { customerOf } from "../customers/words.ts";
import { Block, Button, Chip, Empty, IconButton, Menu, MenuCheck, MenuLine, Note, Split, Table, Tabs, Unmatched } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { useBefore } from "../shell/before.ts";
import { BarTools } from "../shell/bar.tsx";
import { Find } from "../shell/find.tsx";
import { Nothing, setting } from "../shell/nothing.tsx";

const search = z.object({
  q: typed,
  only: z.enum(["trouble", "here"]).optional().catch(undefined),
  plan: z.string().optional().catch(undefined),
  /** Those who are worth the most first, not the last seen. */
  order: z.enum(["worth"]).optional().catch(undefined),
  /** The customer that is read. */
  at: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/customers/")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: CustomersRoute });

/** So many rows of the list are seen before it is scrolled. */
const IN_SIGHT = 15;
const NOBODY = { trouble: "Nobody is in trouble", here: "Nobody is on the site" } as const;

/** Every customer of the period, the last seen first, and one of them read. */
function CustomersRoute() {
  const { at: { q = "", only, plan: tier, order, at }, step, set } = useAddress(Route);
  const [open, slim] = [useOpen(), useSlim()];
  const { params } = useScope();
  const wanted = useDeferredValue(q.trim());
  const asked = useScoped(customerListFn, { ...(wanted && { q: wanted }), ...(only && { only }), ...(tier && { plan: tier }) });
  const { data } = asked;
  const counts = data?.counts;
  const total = counts?.[only ?? "all"] ?? 0;
  const rows = useMemo(() => (order === "worth" ? data?.rows.toSorted((a, b) => (b.worth ?? -1) - (a.worth ?? -1)) : data?.rows), [data, order]);
  // Nothing chosen: of those in sight, whoever is in trouble is read, and of several the one that asks the most. It stays while the order changes.
  const view = JSON.stringify([wanted, only, tier]);
  const [first, setFirst] = useState<{ view: string; id: string } | null>(null);
  if (rows?.[0] && !asked.isPlaceholderData && (first?.view !== view || !rows.some(({ id }) => id === first.id))) setFirst({ view, id: rows.slice(0, IN_SIGHT).toSorted((a, b) => Number(b.trouble !== null) - Number(a.trouble !== null) || b.requests - a.requests)[0]!.id });
  const here = rows?.find(({ id }) => id === (at ?? first?.id)) ?? rows?.[0];
  const [from, to] = [data?.from ?? params.from, data?.to ?? params.to];
  const before = useBefore(customerListFn, {}, { part: "customer", isEmpty: rows?.length === 0 && !wanted && !only && !tier });
  const [since, until] = before ? [before.period.from, before.period.to] : [from, to];
  const columns = useMemo(() => columnsFor([since, until], only === "trouble"), [since, until, only]);
  const all = () => step({ q: undefined, only: undefined, plan: undefined, at: undefined });
  const list = (
    <Block
      list
      title="Customers"
      tabs={<Tabs label="Which customers" waiting={!counts} value={only ?? "all"} onChange={(next) => step({ only: next === "all" ? undefined : next, at: undefined })} tabs={[{ value: "all", label: "All", count: counts?.all }, { value: "trouble", label: "In trouble", count: counts?.trouble }, { value: "here", label: "On the site", count: counts?.here }]} />}
      actions={tier && <Chip onRemove={() => step({ plan: undefined, at: undefined })}>{tier}</Chip>}
      more={data && (data.worth || data.plans.length > 1) && (
        <Menu align="end" trigger={<IconButton kind="quiet" icon="more" label="Order and plans" />}>
          {data.worth && <><MenuCheck on={order !== "worth"} onChange={() => set({ order: undefined })}>Last seen first</MenuCheck><MenuCheck on={order === "worth"} onChange={() => set({ order: "worth" })}>{`${data.worth.label} first`}</MenuCheck></>}
          {data.worth && data.plans.length > 1 && <MenuLine />}
          {data.plans.length > 1 && data.plans.map((each) => <MenuCheck key={each} on={tier === each} onChange={() => step({ plan: tier === each ? undefined : each, at: undefined })}>{each}</MenuCheck>)}
        </Menu>
      )}
    >
      <Table
        of={asked}
        key={`${view} ${order}`}
        label="Customers"
        pair={only === "trouble"}
        columns={columns}
        rows={rows}
        defaultSort={only === "trouble" || order ? undefined : { column: "seen", desc: true }}
        before={before && { rows: before.data.rows, says: before.says, onOpen: (id) => { const one = before.data.rows.find((each) => each.id === id); if (one) open(customerOf(one), before.period); } }}
        rowId={({ id }) => id}
        selected={slim ? undefined : here?.id}
        onSelect={(id) => { const one = rows?.find((each) => each.id === id); if (slim && one) open(customerOf(one)); else set({ at: id }); }}
        onOpen={(id) => { const one = rows?.find((each) => each.id === id); if (one) open(customerOf(one)); }}
        empty={wanted ? <Unmatched text={wanted} onClear={all} /> : only || tier ? <Empty kind="person" action={<Button onClick={all}>Show all</Button>}>{only ? NOBODY[only] : `Nobody on ${tier}`}</Empty> : <Nothing one="customer" part="customer" kind="person" code={setting("user.id")} />}
      />
      {data && total > data.rows.length && <Note>{`The first ${say.count(data.rows.length)} of ${say.count(total)}`}</Note>}
    </Block>
  );
  return (
    <>
      <BarTools><Find what="Find a customer" q={q} clears={["at"]} onEnter={() => { if (rows?.length === 1) open(customerOf(rows[0]!)); }} /></BarTools>
      <Split label="Customers" lead={list} wide="days" open={false}>{(here || !rows) && <CustomerRead row={here} now={to} />}</Split>
    </>
  );
}
