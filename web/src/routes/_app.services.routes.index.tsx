import { createFileRoute } from "@tanstack/react-router";
import { useMemo, type ReactNode } from "react";
import { z } from "@web/lib/search.ts";
import type { RouteRow, TurnedAway } from "@server/api/routes.ts";
import { routeCallFn, routeListFn, turnedAwayFn } from "@web/fns/routes.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { at as when, count, length, share } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { useBefore } from "../shell/before.ts";
import { Nothing } from "../shell/nothing.tsx";
import { Amount, Answer, Block, ButtonLink, columnsOf, Empty, Field, Hole, Ident, longestOf, Meter, Name, State, Table, Tabs, ThingMenu, TimeLanes, Unmatched, type Columns } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { CallLanes } from "../services/call.tsx";
import { Fault, isWrong, nameOf, routeOf } from "../services/route.tsx";

const VIEWS = ["trouble", "slow", "busy", "refused", "unknown"] as const;
const search = z.object({
  by: z.enum(VIEWS).optional().catch(undefined),
  q: z.string().optional().catch(undefined),
  /** The route under the list. */
  at: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/services/routes/")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, component: RoutesPage });

const row = columnsOf<RouteRow>();
function columnsFor(rows: readonly RouteRow[], by: string, narrow: boolean): Columns<RouteRow> {
  const most = longestOf(rows.map((one) => one.p95));
  const [troubled, busy] = [narrow && by === "trouble", by === "busy"];
  return [
    // What failed has a column of its own. A phone has one figure, the one the list is about.
    row.accessor("route", { header: "Route", cell: ({ row: { original } }) => <Name of={routeOf(original)} plain bare after={!narrow && original.fault && original.fault.kind !== "failing" ? <Fault fault={original.fault} /> : undefined} />, meta: { width: "minmax(220px, 1fr)", phone: "minmax(200px, 1fr)", waits: "call" } }),
    row.accessor("calls", { header: "Requests", cell: (cell) => <strong>{count(cell.getValue())}</strong>, meta: { width: "104px", align: "end", phone: busy ? "104px" : false, roomy: !busy } }),
    row.accessor("failed", { header: "Failed", cell: ({ row: { original: { failed, fault } } }) => (failed ? <State tone={fault?.kind === "failing" ? "bad" : undefined}>{share(failed)}</State> : "0%"), meta: { width: "94px", align: "end", quiet: true, phone: false, roomy: busy } }),
    row.accessor((one) => one.p95, { id: "took", header: "", enableSorting: false, cell: ({ row: { original: { p95 } } }) => <Meter value={p95} of={most} label="p95" />, meta: { width: "192px", phone: false, waits: "bar" } }),
    ...(troubled ? [row.display({ id: "wrong", header: "", cell: ({ row: { original: { fault, p95 } } }) => (fault ? <Fault fault={fault} /> : length(p95)), meta: { align: "end", phone: "128px" } })] : []),
    row.accessor("p95", { header: "p95", cell: (cell) => <strong><Amount>{length(cell.getValue())}</Amount></strong>, meta: { width: "94px", align: "end", phone: troubled || busy ? false : "84px" } }),
  ];
}
const ORDER = { trouble: undefined, slow: { column: "p95", desc: true }, busy: { column: "calls", desc: true } } as const;

const RANKS = { slow: "p95", busy: "calls" } as const;

function RoutesPage() {
  const { at: { by = "trouble", q = "", at }, step, set } = useAddress(Route);
  const go = useGo();
  const narrow = useNarrow();
  const slim = useSlim();
  const asked = useScoped(routeListFn, {});
  const { data } = asked;
  const rows = useMemo(() => data?.rows.filter(({ id }) => id.toLowerCase().includes(q.trim().toLowerCase())), [data, q]);
  const before = useBefore(routeListFn, {}, { part: "request", isEmpty: data?.rows.length === 0 });
  const all = before?.data.rows ?? data?.rows;
  const columns = useMemo(() => columnsFor(all ?? [], by, narrow), [all, by, narrow]);
  // The first of the list is read, and each tab has an order of its own.
  const first = by === "slow" || by === "busy" ? rows?.reduce<RouteRow | undefined>((most, one) => (!most || one[RANKS[by]] > most[RANKS[by]] ? one : most), undefined) : rows?.[0];
  const here = rows?.find(({ id }) => id === at) ?? first;
  const list = {
    list: true,
    title: by === "refused" ? "Refused requests" : by === "unknown" ? "Addresses without a route" : "Routes",
    tabs: <Tabs label="Which routes" value={by} onChange={(next) => step({ by: next === "trouble" ? undefined : next, at: undefined })} tabs={[{ value: "trouble", label: "Trouble" }, { value: "slow", label: "Slowest" }, { value: "busy", label: "Busiest" }, { value: "refused", label: "Refused" }, { value: "unknown", label: "No route" }]} />,
    actions: <Field label="Find a route" hideLabel icon="search" type="search" placeholder="Find a route" shortcut="/" value={q} onValueChange={(next: string) => set({ q: next || undefined, at: undefined })} />,
  };
  if (by === "refused" || by === "unknown") return <Block {...list}><Away which={by} q={q} /></Block>;
  const read = (id: string) => { const found = all?.find((one) => one.id === id); if (found) { const { to, search } = toOf(routeOf(found)); go(to, { ...search, ...before?.period }); } };
  return (
    <>
      <Block {...list}>
        <Table
          of={asked}
          key={by}
          label="Routes"
          tall
          columns={columns}
          rows={rows}
          before={before && { rows: before.data.rows, says: before.says, onOpen: read }}
          rowId={(one) => one.id}
          selected={slim ? undefined : here?.id}
          onSelect={slim ? undefined : (id) => set({ at: id })}
          onOpen={read}
          defaultSort={ORDER[by]}
          empty={q ? <Unmatched text={q} onClear={() => set({ q: undefined })} /> : <Nothing one="request" part="request" kind="service" />}
        />
      </Block>
      {/* Where there is no room for both, a press opens its page. */}
      {!slim && rows?.length !== 0 && !(asked.error && !data) && <Under route={here} called={here ? nameOf(here) : at} />}
    </>
  );
}

/** The route that is chosen, under the list: what its slowest request waited for, or the last that failed when it fails. */
function Under({ route, called }: { route: RouteRow | undefined; called: string | undefined }) {
  const fails = route?.fault?.kind === "failing";
  const asked = useScoped(routeCallFn, { method: route?.method ?? "", route: route?.route ?? "", ...(fails && { failed: true }) }, { enabled: route !== undefined });
  const of = route && routeOf(route);
  const block = (drawn: ReactNode, acts?: ReactNode) => (
    <Block kind="service" tone={isWrong(route?.fault ?? null) ? "bad" : undefined} title={called ? <Ident>{called}</Ident> : <Hole w={210} />} link={of && <Go {...toOf(of)} />} tag={<Fault fault={route?.fault ?? null} />}
      actions={of && <><ThingMenu of={of} kind="secondary" />{acts}<ButtonLink render={<Go {...toOf(of)} />}>Open route</ButtonLink></>}>{drawn}</Block>
  );
  return (
    <Answer of={asked} waiting={block(<TimeLanes waiting label={ONE} />, <Hole w={104} as="control" />)}>
      {(call) => block(<CallLanes label={ONE} call={call} />, call?.lanes && <ButtonLink icon="traces" render={<Go {...toOf({ is: "trace", id: call.trace })} />}>Open trace</ButtonLink>)}
    </Answer>
  );
}
const ONE = "One request";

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
