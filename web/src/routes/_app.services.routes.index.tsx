import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { RoutePage, RouteRow, TurnedAway } from "@server/api/routes.ts";
import { routeListFn, routePageFn, turnedAwayFn } from "@web/fns/routes.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { at as when, count, length, rate, share } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Nothing } from "../shell/nothing.tsx";
import { Answer, Block, ButtonLink, columnsOf, Empty, Field, Hole, Ident, longestOf, Name, Shares, Split, State, Table, Tabs, ThingMenu, Unmatched, usePlan, type Columns } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { spentOn } from "../services/parts.tsx";
import { Culprit, Fault, isWrong, nameOf, OneCall, Opening, routeOf, STORY, storyOf, type Story } from "../services/route.tsx";

const VIEWS = ["trouble", "slow", "busy", "refused", "unknown"] as const;
const search = z.object({
  by: z.enum(VIEWS).optional().catch(undefined),
  q: z.string().optional().catch(undefined),
  /** The route in the rail. */
  at: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/services/routes/")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, component: RoutesPage });

const row = columnsOf<RouteRow>();
function columnsFor(rows: readonly RouteRow[], by: string, narrow: boolean): Columns<RouteRow> {
  const most = longestOf(rows.map((one) => one.p95));
  const [troubled, busy] = [narrow && by === "trouble", by === "busy"];
  return [
    // What failed has a column of its own. A phone has one figure, the one the list is about.
    row.accessor("route", { header: "Route", cell: ({ row: { original } }) => <Name of={routeOf(original)} plain bare after={!narrow && original.fault && original.fault.kind !== "failing" ? <Fault fault={original.fault} /> : undefined} />, meta: { width: "minmax(220px, 2.6fr)", phone: "minmax(200px, 1fr)", waits: "call" } }),
    row.accessor("perMinute", { header: "Requests/min", cell: (cell) => rate(cell.getValue()), meta: { width: "116px", align: "end", phone: busy ? "116px" : false, roomy: !busy } }),
    row.accessor("failed", { header: "Failed", cell: ({ row: { original: { failed, fault } } }) => (failed ? <State tone={fault?.kind === "failing" ? "bad" : undefined}>{share(failed)}</State> : "0%"), meta: { width: "94px", align: "end", phone: false, roomy: busy } }),
    row.accessor("took", { header: "Time", enableSorting: false, cell: ({ row: { original: { parts, p95 } } }) => <Shares parts={scaled(parts, p95)} of={most} format={length} />, meta: { width: "minmax(96px, 1fr)", phone: false, waits: "bar" } }),
    ...(troubled ? [row.display({ id: "wrong", header: "", cell: ({ row: { original: { fault, p95 } } }) => (fault ? <Fault fault={fault} /> : length(p95)), meta: { align: "end", phone: "112px" } })] : []),
    row.accessor("p95", { header: "p95", cell: (cell) => length(cell.getValue()), meta: { width: "94px", align: "end", phone: troubled || busy ? false : "84px" } }),
  ];
}
/** The bar is as long as the p95, cut as an average call is. */
function scaled(parts: RouteRow["parts"], p95: number) {
  const all = spentOn(parts);
  const whole = all.reduce((sum, { value }) => sum + value, 0);
  return all.map((part) => ({ ...part, value: whole ? (part.value / whole) * p95 : 0 }));
}
const ORDER = { trouble: undefined, slow: { column: "p95", desc: true }, busy: { column: "perMinute", desc: true } } as const;

function RoutesPage() {
  const { at: { by = "trouble", q = "", at }, step, set } = useAddress(Route);
  const go = useGo();
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const asked = useScoped(routeListFn, {});
  const { data } = asked;
  const rows = useMemo(() => data?.rows.filter(({ id }) => id.toLowerCase().includes(q.trim().toLowerCase())), [data, q]);
  const columns = useMemo(() => columnsFor(data?.rows ?? [], by, narrow), [data, by, narrow]);
  const here = rows?.find(({ id }) => id === at) ?? rows?.[0];
  const list = {
    list: true,
    title: by === "refused" ? "Refused requests" : by === "unknown" ? "Addresses without a route" : "Routes",
    tabs: <Tabs label="Which routes" value={by} onChange={(next) => step({ by: next === "trouble" ? undefined : next, at: undefined })} tabs={[{ value: "trouble", label: "Trouble" }, { value: "slow", label: "Slowest" }, { value: "busy", label: "Busiest" }, { value: "refused", label: "Refused" }, { value: "unknown", label: "No route" }]} />,
    actions: <Field label="Find a route" hideLabel icon="search" type="search" placeholder="Find a route" shortcut="/" value={q} onValueChange={(next: string) => set({ q: next || undefined, at: undefined })} />,
  };
  if (by === "refused" || by === "unknown") return <Block {...list}><Away which={by} q={q} /></Block>;
  return (
    <Split label="This route" open={open && here !== undefined} onClose={() => setOpen(false)} rail={rows?.length === 0 || (asked.error && !data) ? null : <Rail route={here} called={here ? nameOf(here) : at} />}>
      <Block {...list}>
        <Table
          of={asked}
          key={by}
          label="Routes"
          tall
          columns={columns}
          rows={rows}
          rowId={(one) => one.id}
          selected={here?.id}
          onSelect={(id) => { set({ at: id }); setOpen(true); }}
          onOpen={(id) => { const found = rows?.find((one) => one.id === id); if (found) { const { to, search } = toOf(routeOf(found)); go(to, search); } }}
          isBad={(one) => isWrong(one.fault)}
          defaultSort={ORDER[by]}
          empty={q ? <Unmatched text={q} onClear={() => set({ q: undefined })} /> : <Nothing one="request" part="request" kind="service" />}
        />
      </Block>
    </Split>
  );
}

function Rail({ route, called }: { route: RouteRow | undefined; called: string | undefined }) {
  const asked = useScoped(routePageFn, { method: route?.method ?? "", route: route?.route ?? "" }, { enabled: route !== undefined });
  const story = usePlan("route beside", asked.data && storyOf(asked.data, true), STORY);
  return <Answer of={asked} waiting={<Beside row={route} called={called} story={story} />}>{(page) => <Beside row={route} called={called} page={page} story={story} />}</Answer>;
}
/** What the list says of it is there before its own answer. Its figure says what is wrong, so no tag repeats it. */
function Beside({ row, called, page, story }: { row: RouteRow | undefined; called: string | undefined; page?: RoutePage; story: Story }) {
  const fault = page ? page.fault : (row?.fault ?? null);
  const of = row && routeOf(row);
  return (
    <>
      <Block kind="service" tone={isWrong(fault) ? "bad" : undefined} title={called ? <Ident>{called}</Ident> : <Hole w={210} />} link={of && <Go {...toOf(of)} />} actions={of && <><ThingMenu of={of} /><ButtonLink render={<Go {...toOf(of)} />}>Open</ButtonLink></>}>
        <Opening route={page} />
      </Block>
      <OneCall route={page} story={story} />
      <Culprit route={page} story={story} short />
    </>
  );
}

const away = columnsOf<TurnedAway>();
const AWAY: Columns<TurnedAway> = [
  away.accessor("path", { header: "Address", cell: ({ row: { original } }) => <Ident lead={original.method} leadWidth={60}>{original.path || "/"}</Ident>, meta: { width: "minmax(220px, 2.6fr)", phone: "minmax(200px, 1fr)", waits: "call" } }),
  away.accessor("why", { header: "Reason", cell: (cell) => (/^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/.test(cell.getValue()) ? <Ident>{cell.getValue()}</Ident> : cell.getValue()), meta: { width: "minmax(156px, 1fr)", phone: false } }),
  away.accessor("from", { header: "Customers", cell: (cell) => count(cell.getValue()), meta: { width: "110px", align: "end", phone: false } }),
  away.accessor("last", { header: "Last", cell: (cell) => when(cell.getValue(), "full"), meta: { width: "132px", align: "end", phone: false } }),
  away.accessor("n", { header: "Requests", cell: (cell) => count(cell.getValue()), meta: { width: "90px", align: "end" } }),
];
const awayId = (one: TurnedAway) => `${one.method} ${one.path} ${one.why}`;
function Away({ which, q }: { which: "refused" | "unknown"; q: string }) {
  const go = useGo();
  const asked = useScoped(turnedAwayFn, { which });
  const rows = asked.data?.filter(({ method, path }) => `${method} ${path}`.toLowerCase().includes(q.trim().toLowerCase()));
  const open = (id: string) => { const one = rows?.find((each) => awayId(each) === id); if (one) { const { to, search } = toOf({ is: "field", field: "path", value: one.path }); go(to, search); } };
  return <Table of={asked} label={which === "refused" ? "Refused requests" : "Addresses without a route"} columns={AWAY} rows={rows} rowId={awayId} onOpen={open} empty={<Empty kind="service">{which === "refused" ? "Nobody was refused" : "Every address has a route"}</Empty>} />;
}
