import { createFileRoute, redirect } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { StatementList, StatementPage, StatementRow } from "@server/api/statements.ts";
import { statementListFn, statementPageFn } from "@web/fns/statements.ts";
import { tableSizesFn } from "@web/fns/tables.ts";
import { useAddress } from "@web/lib/address.ts";
import { useFn, useScoped } from "@web/lib/api.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { pace } from "@web/lib/rate.ts";
import { count, rate, share, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Answer, Block, ButtonLink, columnsOf, Compared, Field, Figures, Hole, Ident, Measure, Name, Segmented, Split, Table, Tabs, Unmatched, usePlan, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { toCome } from "../services/plan.ts";
import { shortSql, titleOfStatement } from "../services/sql.ts";
import { AROUND, aroundOf, CalledBy, onDisk, Places, queryOf, ran, Sql, StatementOpening, statementColumns, statementWrong, type Around } from "../services/statement.tsx";
import { Nothing } from "../shell/nothing.tsx";

const ORDERS = ["trouble", "time", "slow"] as const;
const search = z.object({
  what: z.enum(["tables"]).optional().catch(undefined),
  by: z.enum(ORDERS).optional().catch(undefined),
  q: z.string().optional().catch(undefined),
  /** The query or the table in the rail. */
  at: z.string().optional().catch(undefined),
  /** An address of V1 names the table here. */
  table: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/services/database/")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, beforeLoad: ({ search: { table, ...rest } }) => {
  if (table) throw redirect({ to: "/services/database/tables/$name", params: { name: table }, search: { ...rest, view: "rows" } });
}, component: DatabasePage });

const ORDER = { trouble: undefined, time: { column: "share", desc: true }, slow: { column: "each", desc: true } } as const;
type Size = NonNullable<Awaited<ReturnType<typeof tableSizesFn>>>[number];
type TableRow = { name: string; reads: number; writes: number; share: number; queries: StatementRow[]; size: Size | null };
/** The tables that queries touched, and those the database holds besides. */
function tablesOf(rows: readonly StatementRow[], sizes: readonly Size[]): TableRow[] {
  const asked = Map.groupBy(rows.filter(({ table }) => table), ({ table }) => table);
  const known = new Map(sizes.map((size) => [size.name, size]));
  return [...new Set([...asked.keys(), ...known.keys()])].map((name) => {
    const queries = asked.get(name) ?? [];
    const sum = (read: (row: StatementRow) => number) => queries.reduce((all, row) => all + read(row), 0);
    return { name, reads: sum((row) => (row.reads ? row.perMinute : 0)), writes: sum((row) => (row.reads ? 0 : row.perMinute)), share: sum(({ share }) => share), queries, size: known.get(name) ?? null };
  }).toSorted((a, b) => b.share - a.share || (b.size?.bytes ?? 0) - (a.size?.bytes ?? 0));
}
const tableOf = (name: string) => ({ is: "table", name }) satisfies Subject;
const table = columnsOf<TableRow>();
const tableColumns = (top: number, sized: boolean): Columns<TableRow> => [
  table.accessor("name", { header: "Table", cell: (cell) => <Name of={tableOf(cell.getValue())} plain bare />, meta: { width: "minmax(160px, 1fr)" } }),
  ...(sized ? [
    table.accessor((row) => row.size?.rows ?? -1, { id: "rows", header: "Rows", cell: ({ row: { original: { size } } }) => size && count(size.rows), meta: { width: "92px", align: "end" as const, phone: false as const } }),
    table.accessor((row) => row.size?.bytes ?? -1, { id: "size", header: "Size", cell: ({ row: { original: { size } } }) => size && onDisk(size.bytes), meta: { width: "80px", align: "end" as const } }),
  ] : []),
  table.accessor("reads", { header: "Reads/min", cell: ({ row: { original: { queries, reads } } }) => queries.length > 0 && rate(reads), meta: { width: "96px", align: "end" } }),
  table.accessor("writes", { header: "Writes/min", cell: ({ row: { original: { queries, writes } } }) => queries.length > 0 && rate(writes), meta: { width: "98px", align: "end", phone: false } }),
  table.accessor("share", { header: "Of the time", cell: ({ row: { original } }) => original.queries.length > 0 && <Compared share={original.share / (top || 1)}>{share(original.share)}</Compared>, meta: { width: "minmax(142px, 1.2fr)", phone: false, waits: "compared" } }),
];
const topOf = (rows: readonly { share: number }[] | undefined) => Math.max(0, ...(rows ?? []).map(({ share }) => share));

/** The first time, before it is known what the database tells of itself. */
const FIRST: FigureToCome[] = [{ id: "calls", label: "Queries a minute", trend: true }, { id: "each", label: "Each", trend: true }, { id: "failed", label: "Failed", trend: true }, { id: "connections", label: "Connections in use", trend: true }, { id: "cached", label: "Read from cache", trend: true }, { id: "size", label: "Size", trend: true }];

function DatabasePage() {
  const { at: { what, by = "trouble", q = "", at }, step, set } = useAddress(Route);
  const show = useOpen();
  const narrow = useNarrow();
  const [open, setOpen] = useState(false);
  const { env, from, to } = useScope();
  const asked = useScoped(statementListFn, {});
  const { data } = asked;
  const said = q.trim().toLowerCase();
  const rows = useMemo(() => data?.rows.filter(({ statement }) => shortSql(statement).toLowerCase().includes(said) || statement.toLowerCase().includes(said)), [data, said]);
  const sizes = useFn(tableSizesFn, { env }, { enabled: what === "tables", staleTime: 60_000, refetchInterval: false });
  const tables = useMemo(() => (data && !sizes.isPending ? tablesOf(data.rows, sizes.data ?? []).filter(({ name }) => name.toLowerCase().includes(said)) : undefined), [data, sizes.data, sizes.isPending, said]);
  const sized = usePlan("tables sized", sizes.isPending ? undefined : Boolean(sizes.data), true);
  const columns = useMemo(() => statementColumns(topOf(data?.rows), narrow, by === "trouble"), [data, narrow, by]);
  const heads = useMemo(() => tableColumns(topOf(tables), sized), [tables, sized]);
  const figures = data && (data.rows.length ? figuresOf(data, [from, to]) : []);
  const awaited = usePlan("database", figures && toCome(figures), FIRST);
  const shown = <T extends { id: string }>(all: readonly T[]) => (narrow ? all.filter(({ id }) => HANDY.has(id)) : all);

  const here = rows?.find(({ hash }) => hash === at) ?? rows?.[0];
  const there = tables?.find(({ name }) => name === at) ?? tables?.[0];
  const none = (what ? tables : rows)?.length === 0 || (asked.error && !data);
  const list = {
    label: what ? "Tables" : "Queries",
    onSelect: (id: string) => { set({ at: id }); setOpen(true); },
    of: asked,
    empty: q ? <Unmatched text={q} onClear={() => set({ q: undefined })} /> : <Nothing one="query" part="query" kind="database" />,
  };
  const find = what ? "Find a table" : "Find a query, a table";
  return (
    <>
      {figures ? figures.length > 0 && <Figures label="The database" figures={shown(figures)} /> : !asked.error && awaited.length > 0 && <Figures label="The database" waiting figures={shown(awaited)} />}
      <Split label={what ? "This table" : "This query"} open={open && !none} onClose={() => setOpen(false)} rail={none ? null : what ? <OneTable table={there} called={there?.name ?? at} /> : <Rail row={here} />}>
        <Block
          list title={list.label}
          tabs={<Tabs label="What to list" value={what ?? "queries"} onChange={(next) => step({ what: next === "tables" ? next : undefined, at: undefined, by: undefined })} tabs={[{ value: "queries", label: "Queries" }, { value: "tables", label: "Tables" }]} />}
          actions={<>
            <Field label={find} hideLabel icon="search" type="search" placeholder={find} shortcut="/" value={q} onValueChange={(next: string) => set({ q: next || undefined, at: undefined })} />
            {!what && <Segmented label="Order" value={by} onChange={(next) => step({ by: next === "trouble" ? undefined : next, at: undefined })} options={[{ value: "trouble", label: "Trouble" }, { value: "time", label: "Most time" }, { value: "slow", label: "Slowest" }]} />}
          </>}
        >
          {what ? (
            <Table key="tables" {...list} columns={heads} rows={tables} rowId={({ name }) => name} selected={there?.name} onOpen={(name) => show(tableOf(name))} />
          ) : (
            <Table key={by} {...list} columns={columns} rows={rows} rowId={({ hash }) => hash} selected={here?.hash} onOpen={(hash) => show({ is: "query", hash })} isBad={({ fault }) => statementWrong(fault)} defaultSort={ORDER[by]} />
          )}
        </Block>
      </Split>
    </>
  );
}

/** What a phone keeps of the figures: the list is under them. */
const HANDY = new Set(["calls", "each", "failed", "connections"]);
function figuresOf({ calls, each, failed, previous, connections, holds, series }: StatementList, period: readonly [number, number]): Figure[] {
  return [
    { id: "calls", ...pace("Queries", calls, period, previous?.calls), trend: series.calls.slice(0, -1) },
    { id: "each", label: "Each", value: ran(each), note: previous ? `was ${ran(previous.each)}` : undefined, trend: series.each },
    { id: "failed", label: "Failed", value: count(failed), note: holds?.deadlocks ? times(holds.deadlocks, "deadlock") : undefined, tone: failed || holds?.deadlocks ? "bad" : undefined, trend: series.failed },
    ...(connections ? [{ id: "connections", label: "Connections in use", value: count(connections.used), note: `of ${count(connections.open)} open`, trend: series.connections }] : []),
    ...(holds ? [
      ...(holds.cached === null ? [] : [{ id: "cached", label: "Read from cache", value: share(holds.cached), trend: series.holds.cached }]),
      { id: "size", label: "Size", value: onDisk(holds.size), trend: series.holds.size },
    ] : []),
  ];
}

function Rail({ row }: { row: StatementRow | undefined }) {
  const asked = useScoped(statementPageFn, { hash: row?.hash ?? "" }, { enabled: row !== undefined });
  const around = usePlan("query beside", asked.data && aroundOf(asked.data, true), AROUND);
  return <Answer of={asked} waiting={<Beside row={row} around={around} />}>{(page) => <Beside row={row} page={page} around={around} />}</Answer>;
}
/** The list has its name, its state and its SQL already: they do not wait for the rest. */
function Beside({ row, page, around }: { row: StatementRow | undefined; page?: StatementPage; around: Around }) {
  const one = page ?? row;
  const of = one && queryOf(one);
  return (
    <>
      <Block kind="database" tone={one && statementWrong(one.fault) ? "bad" : undefined} title={one ? <Ident as="sql">{titleOfStatement(one)}</Ident> : <Hole w={180} />} link={of && <Go {...toOf(of)} />} actions={of && <ButtonLink render={<Go {...toOf(of)} />}>Open</ButtonLink>}>
        <StatementOpening one={page} />
      </Block>
      <Sql statement={one?.statement} lines={around.sql} />
      <Places one={page} waiting={around.places} short />
      <CalledBy one={page} waiting={around.callers} most={4} />
    </>
  );
}

const inside = columnsOf<StatementRow>();
const INSIDE: Columns<StatementRow> = [
  inside.accessor("statement", { header: "Query", enableSorting: false, cell: ({ row: { original } }) => <Name of={queryOf(original)} plain bare />, meta: { width: "minmax(200px, 1fr)" } }),
  inside.accessor("each", { header: "Each", enableSorting: false, cell: (cell) => ran(cell.getValue()), meta: { width: "84px", align: "end" } }),
];
function OneTable({ table, called }: { table: TableRow | undefined; called: string | undefined }) {
  const show = useOpen();
  const address = called === undefined ? undefined : toOf(tableOf(called));
  const { queries, size } = table ?? {};
  return (
    <>
      <Block kind="database" title={called ? <Ident as="sql">{called}</Ident> : <Hole w={140} />} link={address && <Go {...address} />} actions={address && <ButtonLink render={<Go {...address} />}>Open</ButtonLink>}>
        {!table ? <Measure /> : queries!.length ? <Measure value={share(table.share)} label="of the time" aside={`${rate(table.reads)} read, ${rate(table.writes)} written a minute`} /> : size && <Measure value={onDisk(size.bytes)} label="on disk" aside="no query in this period" />}
      </Block>
      {(!queries || queries.length > 0) && <Block kind="find" title="Queries on it"><Table label="Queries on it" fit columns={INSIDE} rows={queries} rowId={({ hash }) => hash} onOpen={(hash) => show({ is: "query", hash })} empty="" /></Block>}
    </>
  );
}
