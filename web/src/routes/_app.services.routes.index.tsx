import { createFileRoute } from "@tanstack/react-router";
import { Fragment, useMemo } from "react";
import { z } from "@web/lib/search.ts";
import type { RoutePage, RouteRow, TurnedAway } from "@server/api/routes.ts";
import { routeListFn, routePageFn, turnedAwayFn } from "@web/fns/routes.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useGo } from "@web/lib/go.tsx";
import { at as when, count, length, share } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Nothing } from "../shell/nothing.tsx";
import { Amount, Answer, Block, ButtonLink, columnsOf, Empty, Field, Figures, Hole, Ident, longestOf, Meter, Name, Pairs, Read, State, Table, Tabs, ThingMenu, TwoSides, Unmatched, usePlan, type Columns } from "../kit/index.ts";
import { useNarrow, useSlim } from "../kit/media.ts";
import { CallBrief } from "../services/call.tsx";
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
    ...(troubled ? [row.display({ id: "wrong", header: "", cell: ({ row: { original: { fault, p95 } } }) => (fault ? <Fault fault={fault} /> : length(p95)), meta: { align: "end", phone: "112px" } })] : []),
    row.accessor("p95", { header: "p95", cell: (cell) => <strong><Amount>{length(cell.getValue())}</Amount></strong>, meta: { width: "94px", align: "end", phone: troubled || busy ? false : "84px" } }),
  ];
}
const ORDER = { trouble: undefined, slow: { column: "p95", desc: true }, busy: { column: "calls", desc: true } } as const;

function RoutesPage() {
  const { at: { by = "trouble", q = "", at }, step, set } = useAddress(Route);
  const go = useGo();
  const narrow = useNarrow();
  const slim = useSlim();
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
  const read = (id: string) => { const found = rows?.find((one) => one.id === id); if (found) { const { to, search } = toOf(routeOf(found)); go(to, search); } };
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

/** What a wait of it draws: the names of its facts. */
type Plan = { facts: string[]; act: boolean };
const FIRST: Plan = { facts: ["Queries a request", "Answers", "Last"], act: true };

/** The route that is chosen, under the list: its p95 and the facts that go with it beside one of its calls, on one scale. */
function Under({ route, called }: { route: RouteRow | undefined; called: string | undefined }) {
  const asked = useScoped(routePageFn, { method: route?.method ?? "", route: route?.route ?? "" }, { enabled: route !== undefined });
  const plan = usePlan("route under", asked.data && { facts: factsOf(asked.data).map(([name]) => name), act: asked.data.call !== null }, FIRST);
  const of = route && routeOf(route);
  const file = (page?: RoutePage) => {
    const fault = page ? page.fault : (route?.fault ?? null);
    return (
      <Block kind="service" tone={isWrong(fault) ? "bad" : undefined} title={called ? <Ident>{called}</Ident> : <Hole w={210} />} link={of && <Go {...toOf(of)} />} tag={<Fault fault={fault} />}
        actions={of && <><ThingMenu of={of} />{page ? page.call && <ButtonLink icon="traces" render={<Go {...toOf({ is: "trace", id: page.call.trace })} />}>Open trace</ButtonLink> : plan.act && <Hole w={104} as="control" />}<ButtonLink render={<Go {...toOf(of)} />}>Open</ButtonLink></>}>
        <TwoSides narrow={<><Figures label="This route" {...(page ? { figures: [{ id: "p95", label: "p95", value: length(page.p95), note: page.previous ? `was ${length(page.previous.p95)}` : undefined }] } : { waiting: true, figures: [{ id: "p95", label: "p95", note: true }] })} />{page ? <Pairs of="route" rows={factsOf(page)} /> : <Pairs of="route" waiting={plan.facts} />}</>}>
          {page && !page.call ? <Empty kind="traces">No trace of it was kept</Empty> : <CallBrief call={page?.call ?? undefined} hot={(step) => fault?.kind === "queries" && step.id === page?.repeated?.id} />}
        </TwoSides>
      </Block>
    );
  };
  return <Answer of={asked} waiting={file()}>{file}</Answer>;
}
const factsOf = ({ queries, statuses, last }: RoutePage) => [
  ["Queries a request", count(queries)] as const,
  ["Answers", <>{statuses.slice(0, 4).map(({ status }, i) => <Fragment key={status}>{i > 0 && " "}<Read as="status">{String(status)}</Read></Fragment>)}</>] as const,
  ["Last", when(last, "full")] as const,
];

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
