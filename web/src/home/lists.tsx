import { useMemo, useState } from "react";
import type { HomeList, HomeRow } from "@server/api/home.ts";
import type { IssueRow } from "@server/api/issues.ts";
import { homeListFn } from "@web/fns/home.ts";
import { issueListFn } from "@web/fns/issues.ts";
import { useScoped } from "@web/lib/api.ts";
import { change, count, length, share } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, type Columns, columnsOf, Compared, Hole, Ident, MiniBars, Table, Tabs, Trend } from "../kit/index.ts";
import { IssueLine, Seen } from "../shell/issue-line.tsx";
import { shortSql } from "../services/sql.ts";
import { Go, useGo } from "../shell/go.tsx";
import { useShellData } from "../shell/data.ts";
import { LISTS, type Against } from "./choices.ts";
import css from "./home.module.css";

const MOST = 7;
const ABOUT: Record<HomeList, { label: string; one: string; n: string; all: string; to: (row: HomeRow) => string | null }> = {
  routes: { label: "Routes", one: "Route", n: "Requests", all: "/services/routes", to: () => null },
  services: { label: "Services", one: "Service", n: "Requests", all: "/map", to: () => null },
  queries: { label: "Queries", one: "Query", n: "Calls", all: "/services/database", to: ({ id }) => toOf({ is: "query", hash: id }).to },
  providers: { label: "Providers", one: "Provider", n: "Calls", all: "/services/providers", to: ({ id }) => toOf({ is: "provider", name: id }).to },
};

const row = columnsOf<HomeRow>();
const columns = (list: HomeList, /** The slowest of them. */ most: number): Columns<HomeRow> => [
  row.accessor("name", {
    header: ABOUT[list].one,
    enableSorting: false,
    cell: ({ row: { original } }) => (list === "routes" ? <Ident lead={original.lead} leadWidth={52}>{original.name}</Ident> : list === "queries" ? <Ident as="sql">{shortSql(original.name)}</Ident> : original.name),
    meta: { width: "minmax(140px, 1fr)", waits: list === "routes" ? "call" : "name" },
  }),
  row.accessor((one) => one.trend.join(), { id: "trend", header: "", enableSorting: false, cell: ({ row: { original } }) => <Trend values={original.trend} />, meta: { width: "72px", phone: false, waits: "bar" } }),
  row.accessor("n", { header: ABOUT[list].n, cell: (cell) => <span className={css.quiet}>{count(cell.getValue(), "short")}</span>, meta: { width: "80px", align: "end", phone: false } }),
  row.accessor("failed", { header: "Failed", cell: (cell) => <span className={cell.getValue() > 0.004 ? undefined : css.quiet}>{share(cell.getValue())}</span>, meta: { width: "84px", align: "end", phone: "66px" } }),
  row.accessor("p95", { header: "p95", cell: (cell) => <Compared share={cell.getValue() / most}>{length(cell.getValue())}</Compared>, meta: { width: "clamp(76px, calc(100% - 680px), 214px)", align: "end", phone: "70px", waits: "compared" } }),
  row.accessor("change", { id: "change", header: "Change", sortUndefined: "last", cell: (cell) => <span className={(cell.getValue() ?? 0) >= 0.1 ? undefined : css.quiet}>{change(cell.getValue())}</span>, meta: { width: "92px", align: "end", phone: false } }),
];

/** What answers and what gets asked, the slowest first. An endpoint that is pressed becomes what the big chart is about, a service what the page is about. */
export function Slowest({ list, against, onList, route, onRoute, onService }: { list: HomeList; against: Against; onList: (list: HomeList) => void; route: string | null; onRoute: (id: string | null) => void; onService: (service: string) => void }) {
  const go = useGo();
  const asked = useScoped(homeListFn, { list, against });
  // While another list comes, the last one must not stand under its name.
  const data = asked.data?.list === list ? asked.data : undefined;
  const { label, to, all } = ABOUT[list];
  const most = Math.max(1, ...(data?.rows.map(({ p95 }) => p95) ?? []));
  const shown = useMemo(() => columns(list, most), [list, most]);
  const table = (
    <Table
      key={list}
      fit
      most={MOST}
      label={label}
      columns={shown}
      rows={data?.rows}
      rowId={(one) => one.id}
      defaultSort={{ column: "p95", desc: true }}
      {...(list === "routes" ? { selected: route, onSelect: (id: string) => onRoute(id === route ? null : id) } : list === "services" ? { onOpen: onService } : { onOpen: (id: string) => { const one = data?.rows.find((each) => each.id === id); const address = one && to(one); if (address) go(address); } })}
      empty={`No ${ABOUT[list].one.toLowerCase()} in this period`}
    />
  );
  return (
    <Block
      span={7}
      title={label}
      tabs={<Tabs label="Slowest" tabs={LISTS.map((value) => ({ value, label: ABOUT[value].label }))} value={list} onChange={onList} />}
      actions={<ButtonLink kind="quiet" render={<Go to={all} />}>{data ? `All ${count(data.total, "short")}` : <>All <Hole w={18} /></>}</ButtonLink>}
    >
      <Answer of={asked} waiting={table}>{() => table}</Answer>
    </Block>
  );
}

const issue = columnsOf<IssueRow>();
const hot = (one: IssueRow) => one.state !== null;
/** As tall as the list of the slowest beside it: two lines each. */
const MOST_ISSUES = 5;
const ISSUES: Columns<IssueRow> = [
  issue.accessor("title", { header: "Issue", enableSorting: false, cell: ({ row: { original } }) => <IssueLine of={original} />, meta: { width: "minmax(140px, 1fr)", waits: "pair" } }),
  // What did not happen in this period has no bars and no figure.
  issue.accessor((one) => one.trend.join(), { id: "trend", header: "", enableSorting: false, cell: ({ row: { original } }) => original.n > 0 && <MiniBars values={original.trend} bad={hot(original)} />, meta: { width: "104px", align: "end", phone: false, waits: "bar" } }),
  issue.accessor("last", { header: "Last seen", enableSorting: false, cell: ({ row: { original: { last, n } } }) => <Seen last={last} n={n} />, meta: { width: "116px", align: "end", waits: "pair" } }),
];
type Which = "open" | "new" | "mine";
const SAID: Record<Which, string> = { open: "Open issues", new: "New issues", mine: "My issues" };
const NONE: Record<Which, string> = { open: "No open issue", new: "No new issue", mine: "No issue is yours" };

export function Issues() {
  const go = useGo();
  const [which, setWhich] = useState<Which>("open");
  const asked = useScoped(issueListFn, {});
  const me = useShellData().data?.me?.name;
  const rows = asked.data?.rows;
  const lists: Record<Which, IssueRow[] | undefined> = { open: rows, new: rows?.filter(({ state }) => state === "New"), mine: rows?.filter(({ assignee }) => me !== undefined && assignee === me) };
  const table = <Table key={which} fit pair most={MOST_ISSUES} label={SAID[which]} columns={ISSUES} rows={lists[which]} rowId={(one) => one.fp} onOpen={(fp) => go(toOf({ is: "issue", id: fp }).to)} empty={NONE[which]} />;
  return (
    <Block
      span={5}
      title="Issues"
      tabs={<Tabs label="Issues" tabs={[{ value: "open", label: "Open issues", count: asked.data?.counts.open }, { value: "new", label: "New", count: lists.new?.length }, { value: "mine", label: "Mine", count: lists.mine?.length }]} value={which} onChange={setWhich} />}
      actions={<ButtonLink kind="quiet" render={<Go to="/issues" />}>All issues</ButtonLink>}
    >
      <Answer of={asked} waiting={table}>{() => table}</Answer>
    </Block>
  );
}
