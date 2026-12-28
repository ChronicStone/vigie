import { createFileRoute, redirect } from "@tanstack/react-router";
import { lazy, Suspense, useMemo, useState } from "react";
import { z } from "@web/lib/search.ts";
import type { StatementList, StatementRow } from "@server/api/statements.ts";
import { statementListFn } from "@web/fns/statements.ts";
import { tableSizesFn } from "@web/fns/tables.ts";
import { useAddress } from "@web/lib/address.ts";
import { useFn, useScoped } from "@web/lib/api.ts";
import { useOpen } from "@web/lib/go.tsx";
import { pace } from "@web/lib/rate.ts";
import { count, rate, share, times } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { Block, columnsOf, Field, Figures, Meter, Name, Segmented, Split, Table, Tabs, Unmatched, usePlan, type Columns, type Figure, type FigureToCome } from "../kit/index.ts";
import { useNarrow, useOverPage } from "../kit/media.ts";
import { toCome } from "../services/plan.ts";
import { shortSql } from "../services/sql.ts";
import { QueryBeside } from "../services/statement-read.tsx";
import { onDisk, ran, tableOf } from "../services/said.ts";
import { statementColumns, statementWrong } from "../services/statement.tsx";
import type { TableRow } from "../services/table-read.tsx";
import { useBefore } from "../shell/before.ts";
import { Nothing } from "../shell/nothing.tsx";

/** Only for the list of tables. */
const TableBeside = lazy(() => import("../services/table-read.tsx").then((all) => ({ default: all.TableBeside })));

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
const table = columnsOf<TableRow>();
const tableColumns = (top: number, sized: boolean): Columns<TableRow> => [
  table.accessor("name", { header: "Table", cell: (cell) => <Name of={tableOf(cell.getValue())} plain bare />, meta: { width: "minmax(160px, 1fr)" } }),
  ...(sized ? [
    table.accessor((row) => row.size?.rows ?? -1, { id: "rows", header: "Rows", cell: ({ row: { original: { size } } }) => size && count(size.rows), meta: { width: "92px", align: "end" as const, phone: false as const } }),
    table.accessor((row) => row.size?.bytes ?? -1, { id: "size", header: "Size", cell: ({ row: { original: { size } } }) => size && onDisk(size.bytes), meta: { width: "80px", align: "end" as const } }),
  ] : []),
  table.accessor("reads", { header: "Reads/min", cell: ({ row: { original: { queries, reads } } }) => queries.length > 0 && rate(reads), meta: { width: "96px", align: "end" } }),
  table.accessor("writes", { header: "Writes/min", cell: ({ row: { original: { queries, writes } } }) => queries.length > 0 && rate(writes), meta: { width: "98px", align: "end", phone: false } }),
  table.accessor((row) => row.share, { id: "part", header: "", enableSorting: false, cell: ({ row: { original: { share, queries } } }) => queries.length > 0 && <Meter value={share} of={top || 1} label="Share of the time of the database" />, meta: { width: "minmax(60px, 150px)", phone: false, waits: "bar" } }),
  table.accessor("share", { header: "DB time", cell: ({ row: { original } }) => original.queries.length > 0 && <strong>{share(original.share)}</strong>, meta: { width: "88px", align: "end", phone: false } }),
];
const topOf = (rows: readonly { share: number }[] | undefined) => Math.max(0, ...(rows ?? []).map(({ share }) => share));

/** The first time, before it is known what the database tells of itself. */
const FIRST: FigureToCome[] = [{ id: "calls", label: "Queries/min", trend: true }, { id: "each", label: "Avg", trend: true }, { id: "failed", label: "Failed", trend: true }, { id: "cached", label: "Cache hits", beside: true }];

function DatabasePage() {
  const { at: { what, by = "trouble", q = "", at }, step, set } = useAddress(Route);
  const show = useOpen();
  const narrow = useNarrow();
  const isTight = useOverPage();
  const [open, setOpen] = useState(false);
  const { env, from, to } = useScope();
  const asked = useScoped(statementListFn, {});
  const { data } = asked;
  const said = q.trim().toLowerCase();
  const rows = useMemo(() => data?.rows.filter(({ statement }) => shortSql(statement).toLowerCase().includes(said) || statement.toLowerCase().includes(said)), [data, said]);
  const sizes = useFn(tableSizesFn, { env }, { enabled: what === "tables", staleTime: 60_000, refetchInterval: false });
  const tables = useMemo(() => (data && !sizes.isPending ? tablesOf(data.rows, sizes.data ?? []).filter(({ name }) => name.toLowerCase().includes(said)) : undefined), [data, sizes.data, sizes.isPending, said]);
  const sized = usePlan("tables sized", sizes.isPending ? undefined : Boolean(sizes.data), true);
  const before = useBefore(statementListFn, {}, { part: "query", isEmpty: !what && data?.rows.length === 0 });
  const most = topOf(before?.data.rows ?? data?.rows);
  const columns = useMemo(() => statementColumns(most, narrow, by === "trouble"), [most, narrow, by]);
  const heads = useMemo(() => tableColumns(topOf(tables), sized), [tables, sized]);
  const figures = data && (data.rows.length ? figuresOf(data, [from, to], what === "tables") : []);
  const awaited = usePlan(what ? "database tables" : "database", figures && toCome(figures), FIRST);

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
      {figures ? figures.length > 0 && <Figures label="The database" figures={figures} /> : !asked.error && awaited.length > 0 && <Figures label="The database" waiting figures={awaited} />}
      <Split label={what ? "This table" : "This query"} open={open && !none} onClose={() => setOpen(false)} rail={none ? null : what ? <Suspense fallback={<Block list title={there?.name} />}><TableBeside row={there} called={there?.name ?? at} /></Suspense> : <QueryBeside row={here} />}>
        <Block
          list title={list.label}
          tabs={<Tabs label="What to list" value={what ?? "queries"} onChange={(next) => step({ what: next === "tables" ? next : undefined, at: undefined, by: undefined })} tabs={[{ value: "queries", label: "Queries", count: data?.rows.length }, { value: "tables", label: "Tables" }]} />}
          actions={<>
            <Field label={find} hideLabel icon="search" type="search" placeholder={find} shortcut="/" value={q} onValueChange={(next: string) => set({ q: next || undefined, at: undefined })} />
            {!what && <Segmented label="Order" value={by} onChange={(next) => step({ by: next === "trouble" ? undefined : next, at: undefined })} options={[{ value: "trouble", label: "Trouble" }, { value: "time", label: isTight ? "Time" : "Most time" }, { value: "slow", label: "Slowest" }]} />}
          </>}
        >
          {what ? (
            <Table key="tables" {...list} columns={heads} rows={tables} rowId={({ name }) => name} selected={there?.name} onOpen={(name) => show(tableOf(name))} />
          ) : (
            <Table key={by} {...list} columns={columns} rows={rows} before={before && { rows: before.data.rows, says: before.says, onOpen: (hash) => show({ is: "query", hash }, before.period) }} rowId={({ hash }) => hash} selected={here?.hash} onOpen={(hash) => show({ is: "query", hash })} isBad={({ fault }) => statementWrong(fault)} defaultSort={ORDER[by]} />
          )}
        </Block>
      </Split>
    </>
  );
}

/** Four at most. Over the tables stands what the database is, over its queries what it does. */
function figuresOf({ calls, each, failed, previous, connections, holds, series }: StatementList, period: readonly [number, number], ofTables: boolean): Figure[] {
  const { label, ...paced } = pace("Queries", calls, period, previous?.calls);
  const asked: Figure = { id: "calls", label: label.replace(" a minute", "/min"), ...paced, trend: series.calls.slice(0, -1) };
  const cached: Figure[] = holds && holds.cached !== null ? [{ id: "cached", label: "Cache hits", value: share(holds.cached), beside: <Meter value={holds.cached} of={1} label="Read from cache" /> }] : [];
  const used: Figure[] = connections ? [{ id: "connections", label: "Connections", value: count(connections.used), note: `of ${count(connections.open)} open`, trend: series.connections }] : [];
  if (ofTables && holds) return [{ id: "size", label: "Size", value: onDisk(holds.size), trend: series.holds.size }, asked, ...used, ...cached];
  return [
    asked,
    { id: "each", label: "Avg", value: ran(each), note: previous ? `was ${ran(previous.each)}` : undefined, trend: series.each },
    { id: "failed", label: "Failed", value: count(failed), note: holds?.deadlocks ? times(holds.deadlocks, "deadlock") : undefined, tone: failed || holds?.deadlocks ? "bad" : undefined, trend: series.failed },
    ...(cached.length ? cached : used),
  ];
}
