import { lazy, Suspense, useMemo } from "react";
import type { HomeList, HomeRow } from "@server/api/home.ts";
import type { Part } from "@server/api/last.ts";
import { homeListFn } from "@web/fns/home.ts";
import { useScoped } from "@web/lib/api.ts";
import { count, length, share } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Amount, Answer, Block, ButtonLink, type Columns, columnsOf, Compared, Hole, Ident, Meter, Table, Tabs, TwoLines } from "../kit/index.ts";
import { useBefore } from "../shell/before.ts";
import { Go, useGo } from "../shell/go.tsx";
import { LISTS, type Against } from "./choices.ts";
import { useNarrow } from "../kit/media.ts";
import css from "./home.module.css";

/** One list of the four names queries: how they are written in short comes with it. */
const QueryName = lazy(() => import("../services/query-name.tsx"));

/** With the names of the columns, as high as the page has left on a laptop. */
const MOST = 6;
const ABOUT: Record<HomeList, { label: string; one: string; n: string; all: string; to: (row: HomeRow) => string | null }> = {
  routes: { label: "Routes", one: "Route", n: "Requests", all: "/services/routes", to: () => null },
  services: { label: "Services", one: "Service", n: "Requests", all: "/map", to: () => null },
  queries: { label: "Queries", one: "Query", n: "Calls", all: "/services/database", to: ({ id }) => toOf({ is: "query", hash: id }).to },
  providers: { label: "Providers", one: "Provider", n: "Calls", all: "/services/providers", to: ({ id }) => toOf({ is: "provider", name: id }).to },
};
const PART: Record<HomeList, Part> = { routes: "request", services: "request", queries: "query", providers: "call" };

const row = columnsOf<HomeRow>();
const nameOf = (list: HomeList, { lead, name }: HomeRow) => (list === "routes" ? <Ident lead={lead} leadWidth={52}>{name}</Ident> : list === "queries" ? <Suspense fallback={<Hole w={180} />}><QueryName of={name} /></Suspense> : name);
/** On a phone: how slow it is, over its part of the slowest. */
const narrow = (list: HomeList, most: number): Columns<HomeRow> => [
  row.accessor("p95", {
    header: "p95",
    enableSorting: false,
    cell: ({ row: { original } }) => <TwoLines name={nameOf(list, original)} figure={<Amount>{length(original.p95)}</Amount>} under={<Meter value={original.p95} of={most} label={`${original.name}: ${length(original.p95)}`} />} />,
    meta: { width: "minmax(0, 1fr)", waits: "name" },
  }),
];
const columns = (list: HomeList, /** The slowest of them. */ most: number): Columns<HomeRow> => [
  row.accessor("name", {
    header: ABOUT[list].one,
    enableSorting: false,
    cell: ({ row: { original } }) => nameOf(list, original),
    meta: { width: "minmax(140px, 1fr)", waits: list === "routes" ? "call" : "name" },
  }),
  row.accessor("n", { header: ABOUT[list].n, cell: (cell) => count(cell.getValue(), "short"), meta: { width: "80px", align: "end", phone: false } }),
  row.accessor("failed", { header: "Error rate", cell: (cell) => <span className={cell.getValue() > 0.004 ? undefined : css.quiet}>{share(cell.getValue())}</span>, meta: { width: "92px", align: "end", phone: "78px" } }),
  row.accessor("p95", { header: "p95", cell: (cell) => <Compared share={cell.getValue() / most}>{length(cell.getValue())}</Compared>, meta: { width: "clamp(76px, calc(100% - 560px), 260px)", align: "end", phone: "70px", waits: "compared" } }),
];

/** What answers and what gets asked, the slowest first. An endpoint that is pressed becomes what the big chart is about, a service what the page is about. */
export function Slowest({ list, against, onList, route, onRoute, onService }: { list: HomeList; against: Against; onList: (list: HomeList) => void; route: string | null; onRoute: (id: string | null) => void; onService: (service: string) => void }) {
  const go = useGo();
  const asked = useScoped(homeListFn, { list, against });
  // While another list comes, the last one must not stand under its name.
  const data = asked.data?.list === list ? asked.data : undefined;
  const before = useBefore(homeListFn, { list, against }, { part: PART[list], isEmpty: data?.rows.length === 0 });
  const { label, to, all } = ABOUT[list];
  const most = Math.max(1, ...[...(data?.rows ?? []), ...(before?.data.rows ?? [])].map(({ p95 }) => p95));
  const isNarrow = useNarrow();
  const shown = useMemo(() => (isNarrow ? narrow : columns)(list, most), [isNarrow, list, most]);
  const table = (
    <Table
      key={list}
      fit
      tall
      pair={isNarrow}
      most={MOST}
      label={label}
      columns={shown}
      rows={data?.rows}
      before={before && { rows: before.data.rows.slice(0, MOST - 1), says: before.says }}
      rowId={(one) => one.id}
      defaultSort={{ column: "p95", desc: true }}
      {...(list === "routes" ? { selected: route, onSelect: (id: string) => onRoute(id === route ? null : id) } : list === "services" ? { onOpen: onService } : { onOpen: (id: string) => { const one = data?.rows.find((each) => each.id === id); const address = one && to(one); if (address) go(address); } })}
      empty={`No ${ABOUT[list].one.toLowerCase()} in this period`}
    />
  );
  return (
    <Block
      span={8}
      title={label}
      tabs={<Tabs label="Slowest" tabs={LISTS.map((value) => ({ value, label: ABOUT[value].label }))} value={list} onChange={onList} />}
      actions={<ButtonLink kind="quiet" render={<Go to={all} />}>{data ? `All ${count(data.total, "short")}` : <>All <Hole w={18} /></>}</ButtonLink>}
    >
      <Answer of={asked} waiting={table}>{() => table}</Answer>
    </Block>
  );
}
