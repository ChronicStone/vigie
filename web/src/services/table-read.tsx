import type { StatementRow } from "@server/api/statements.ts";
import type { TablePage } from "@server/api/tables.ts";
import { tablePageFn } from "@web/fns/tables.ts";
import { useScoped } from "@web/lib/api.ts";
import { Go, useOpen } from "@web/lib/go.tsx";
import { share } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { type Subject, toOf } from "@web/lib/subject.ts";
import { Amount, Answer, Block, ButtonLink, Chart, ChartGroup, CodeLine, columnsOf, Hole, Ident, Measure, Table, usePlan, Within, type Columns } from "../kit/index.ts";
import { useSlim } from "../kit/media.ts";
import { shortSql, tidySql } from "./sql.ts";
import { onDisk, ran, StatementTag } from "./statement.tsx";
import { FIELDS, worstOf } from "./table.tsx";

export const tableOf = (name: string) => ({ is: "table", name }) satisfies Subject;
/** What the list knows of it already. */
export type TableRow = { name: string; reads: number; writes: number; share: number; queries: StatementRow[]; size: { rows: number; bytes: number } | null };

/** The chosen table, all of it in one block: its part of the database, how it is used, by which queries, and what it is made of. */
export function TableBeside({ row, called }: { row: TableRow | undefined; called: string | undefined }) {
  const asked = useScoped(tablePageFn, { table: called ?? "" }, { enabled: called !== undefined });
  const page = asked.data?.name === called ? asked.data : undefined;
  return <Answer of={asked} waiting={<Read called={called} row={row} />}>{() => <Read called={called} row={row} page={page} />}</Answer>;
}

const MOST = 5;
type Plan = { queries: number; columns: boolean };
const FIRST: Plan = { queries: 2, columns: true };
function Read({ called, row, page }: { called: string | undefined; row: TableRow | undefined; page?: TablePage }) {
  const open = useOpen();
  const slim = useSlim();
  const queries = page?.queries ?? row?.queries;
  const plan = usePlan("table beside", page && { queries: Math.min(MOST, page.queries.length), columns: page.about !== null }, FIRST);
  const its = called === undefined ? undefined : <Go {...toOf(tableOf(called))} />;
  const size = page?.about ?? row?.size;
  const worst = queries && worstOf({ queries });
  const isAsked = queries ? queries.length > 0 : plan.queries > 0;
  return (
    <Block list tone={worst ? "bad" : undefined} title={called ? <Ident as="sql">{called}</Ident> : <Hole w={140} />} link={its} tag={worst && <StatementTag fault={worst.fault} />} actions={its && <ButtonLink render={its}>Open</ButtonLink>}>
      {!queries ? <Measure /> : isAsked ? <Measure value={share(page?.share ?? row?.share ?? 0)} label="of DB time" aside={size && <Amount>{onDisk(size.bytes)}</Amount>} /> : size && <Measure value={onDisk(size.bytes)} label="on disk" aside="no query in this period" />}
      {isAsked && <Use page={page} height={plan.columns ? 120 : 280 + 40 * (MOST - plan.queries)} />}
      {isAsked && <Within title="Queries"><Table label="Queries on it" bare fit={slim || plan.columns} most={MOST} first={plan.queries} columns={QUERIES} rows={queries} rowId={({ hash }) => hash} onOpen={(hash) => open({ is: "query", hash })} empty="" /></Within>}
      {plan.columns && <Within title="Columns"><Table label="Columns" bare dense fit={slim} columns={FIELDS} rows={page?.about?.columns} rowId={({ name }) => name} empty="" /></Within>}
    </Block>
  );
}

/** Read and written, one bar for each length of time. */
function Use({ page, height }: { page: TablePage | undefined; /** All that is left, where nothing is known of its columns. */ height: number }) {
  const { from, to, custom } = useScope();
  const drawn = { title: "Reads and writes", kind: "bars", height } as const;
  const series = [{ id: "reads", label: "Read", tone: 1 as const, values: page?.series.reads ?? [] }, { id: "writes", label: "Written", tone: 2 as const, values: page?.series.writes ?? [] }];
  return <Within title="Calls"><ChartGroup period={[from, to]} now={custom ? undefined : to}>{page ? <Chart {...drawn} parts start={page.start} step={page.step} series={series} /> : <Chart waiting {...drawn} series={series} />}</ChartGroup></Within>;
}

/** Its name is over them, so they leave it out: what they read of it, and how they find it. */
const asked = (statement: string) => (/^select /i.test(statement.trim()) ? tidySql(statement).replace(/\s+/g, " ").replace(/^select (.*?) from \S+/, "$1") : shortSql(statement));
const query = columnsOf<StatementRow>();
const QUERIES: Columns<StatementRow> = [
  query.accessor("statement", { header: "Query", enableSorting: false, cell: (cell) => <CodeLine lang="sql">{asked(cell.getValue())}</CodeLine>, meta: { width: "minmax(200px, 1fr)" } }),
  query.accessor("each", { header: "Avg", enableSorting: false, cell: (cell) => <strong><Amount>{ran(cell.getValue())}</Amount></strong>, meta: { width: "84px", align: "end" } }),
];
