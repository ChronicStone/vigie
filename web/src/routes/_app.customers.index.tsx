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
import { columnsFor, FIRST, type Plan, planOf } from "../customers/list.tsx";
import { CustomerRail } from "../customers/rail.tsx";
import { customerOf } from "../customers/words.ts";
import { Block, Button, Empty, Note, Select, Split, Table, Tabs, Unmatched, usePlan } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { BarTools } from "../shell/bar.tsx";
import { Find } from "../shell/find.tsx";
import { Nothing, setting } from "../shell/nothing.tsx";

const search = z.object({
  q: typed,
  only: z.enum(["trouble", "here"]).optional().catch(undefined),
  plan: z.string().optional().catch(undefined),
  /** The customer in the rail. */
  at: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/customers/")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: CustomersRoute });

const NOBODY = { trouble: "Nobody is in trouble", here: "Nobody is on the site" } as const;
const groupOf = ({ trouble }: { trouble: unknown }) => (trouble ? "In trouble" : "Fine");
const WORTH = { worth: "worth", seen: "seen" } as const;

/** Every customer of the period, those in trouble first, and one of them beside. */
function CustomersRoute() {
  const { at: { q = "", only, plan: tier, at }, step, set } = useAddress(Route);
  const [open, narrow, slim] = [useOpen(), useNarrow(), useSlim()];
  const { params } = useScope();
  const wanted = useDeferredValue(q.trim());
  const [isOpen, setOpen] = useState(false);
  const [sort, setSort] = useState<{ column: string; desc: boolean }>();
  const asked = useScoped(customerListFn, { ...(wanted && { q: wanted }), ...(only && { only }), ...(tier && { plan: tier }) });
  const { data } = asked;
  const counts = data?.counts;
  const total = counts?.[only ?? "all"] ?? 0;
  const plan = usePlan<Plan>("customers", data?.rows.length ? planOf(data, total > data.rows.length) : undefined, FIRST);
  const by = sort && sort.column in WORTH ? (sort.column as keyof typeof WORTH) : undefined;
  // Those in trouble stay above the others, whatever the order in each.
  const rows = useMemo(() => {
    if (!data || !by) return data?.rows;
    const order = data.worth || by === "seen" ? by : "requests";
    return data.rows.toSorted((a, b) => Number(b.trouble !== null) - Number(a.trouble !== null) || (Number(a[order] ?? -1) - Number(b[order] ?? -1)) * (sort!.desc ? -1 : 1));
  }, [data, by, sort]);
  // Nothing chosen: the rail holds the first of the list, and keeps it while the order changes.
  const view = JSON.stringify([wanted, only, tier]);
  const [first, setFirst] = useState<{ view: string; id: string } | null>(null);
  if (rows?.[0] && !asked.isPlaceholderData && (first?.view !== view || !rows.some(({ id }) => id === first.id))) setFirst({ view, id: rows[0].id });
  const here = rows?.find(({ id }) => id === (at ?? first?.id)) ?? rows?.[0];
  const [shape, from, to] = [JSON.stringify(plan), data?.from ?? params.from, data?.to ?? params.to];
  const columns = useMemo(() => columnsFor(JSON.parse(shape) as Plan, [from, to], narrow), [shape, from, to, narrow]);
  const all = () => step({ q: undefined, only: undefined, plan: undefined, at: undefined });
  // The rows are the first of many: how many are in each group is said with them.
  const heads = useMemo(() => ({ "In trouble": { tone: "bad" as const, count: counts?.trouble }, Fine: { tone: "good" as const, count: counts && counts.all - counts.trouble } }), [counts]);
  // On a phone the names of the groups say how many.
  const many = (n: number | undefined) => (narrow ? undefined : n);
  return (
    <>
      <BarTools><Find what="Find a customer" q={q} clears={["at"]} onEnter={() => { if (rows?.length === 1) open(customerOf(rows[0]!)); }} /></BarTools>
      <Split label="This customer" open={isOpen && here !== undefined} onClose={() => setOpen(false)} rail={rows && !here ? null : <CustomerRail row={here} rows={rows ?? []} onSelect={(id) => set({ at: id })} />}>
        <Block list title="Customers" tabs={<Tabs label="Which customers" waiting={!counts && !narrow} value={only ?? "all"} onChange={(next) => step({ only: next === "all" ? undefined : next, at: undefined })} tabs={[{ value: "all", label: "All", count: many(counts?.all) }, { value: "trouble", label: "In trouble", count: many(counts?.trouble) }, { value: "here", label: "On the site", count: many(counts?.here) }]} />} actions={(tier || plan.tiers) && <Select quiet label="Plan" hideLabel value={tier ?? ""} onChange={(next) => step({ plan: next || undefined, at: undefined })} options={[{ value: "", label: "All plans" }, ...(data?.plans ?? (tier ? [tier] : [])).map((value) => ({ value, label: value }))]} />}>
          <Table
            of={asked}
            key={view}
            label="Customers"
            columns={columns}
            rows={rows}
            rowId={({ id }) => id}
            selected={slim ? undefined : here?.id}
            onSelect={(id) => { set({ at: id }); setOpen(true); }}
            onOpen={(id) => { const one = rows?.find((each) => each.id === id); if (one) open(customerOf(one)); }}
            sort={sort}
            onSort={setSort}
            group={only || !counts?.trouble ? undefined : groupOf}
            heads={heads}
            empty={wanted ? <Unmatched text={wanted} onClear={all} /> : only || tier ? <Empty kind="person" action={<Button onClick={all}>Show all</Button>}>{only ? NOBODY[only] : `Nobody on ${tier}`}</Empty> : <Nothing one="customer" part="customer" kind="person" code={setting("user.id")} />}
          />
          {data ? total > data.rows.length && <Note>{`The first ${say.count(data.rows.length)} of ${say.count(total)}`}</Note> : plan.more && <Note />}
        </Block>
      </Split>
    </>
  );
}
