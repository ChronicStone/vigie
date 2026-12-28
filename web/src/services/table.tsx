import type { TablePage } from "@server/api/tables.ts";
import type { ReactNode } from "react";
import { useOpen } from "@web/lib/go.tsx";
import { pace } from "@web/lib/rate.ts";
import { count, often, share } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { Block, type Columns, columnsOf, Empty, type Figure, type FigureToCome, Figures, Hole, Ident, Name, ObjectHeader, Read, Split, Table, Tag, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { toCome } from "./plan.ts";
import { tidySql } from "./sql.ts";
import { onDisk, StatementTag, statementColumns, statementWrong } from "./statement.tsx";

type About = NonNullable<TablePage["about"]>;
type Index = About["indexes"][number];
const index = columnsOf<Index>();
/** "unique", "partial, (state = 'open')", or both: what it promises, and the rows it keeps to. */
const ruleOf = (note: string) => ({ unique: note.startsWith("unique"), where: /partial, \(?(.*?)\)?$/.exec(note)?.[1] });
const indexesOf = (ruled: boolean): Columns<Index> => [
  index.accessor("columns", { header: "Index on", cell: ({ row: { original: { name, columns } } }) => <span title={name}><Ident>{columns}</Ident></span>, meta: { width: "minmax(180px, 1.4fr)" } }),
  ...(ruled ? [index.accessor("note", { header: "Kind", enableSorting: false, cell: ({ row: { original: { note } } }) => { const { unique, where } = ruleOf(note); return <>{unique && `unique${where ? ", " : ""}`}{where && <Read as="sql">{`where ${tidySql(where)}`}</Read>}</>; }, meta: { width: "minmax(130px, 1fr)", phone: false as const } })] : []),
  index.accessor((each) => each.bytes ?? -1, { id: "bytes", header: "Size", cell: ({ row: { original: { bytes } } }) => bytes !== null && onDisk(bytes), meta: { width: "92px", align: "end", phone: false } }),
  // One that keeps values unique does its work without being read. The others cost each write, and give nothing.
  index.accessor((each) => each.reads ?? -1, { id: "reads", header: "Read", cell: ({ row: { original: { reads, idle } } }) => (reads === null ? null : idle ? <Tag tone="quiet">Never read</Tag> : reads === 0 ? "never" : often(reads)), meta: { width: "142px", align: "end", phone: "120px" } }),
];

type Field = About["columns"][number];
const field = columnsOf<Field>();
/** What Postgres calls it, in as few letters as people do. */
const typeOf = (type: string) => type.replace("timestamp with time zone", "timestamptz").replace("timestamp without time zone", "timestamp").replace("character varying", "varchar").replace("character(", "char(").replace("double precision", "float8");
export const FIELDS: Columns<Field> = [
  field.accessor("name", { header: "Column", enableSorting: false, cell: ({ row: { original: { name, primary } } }) => (primary ? <Name of={{ is: "field", field: name, value: name }} plain bare after={<Tag tone="quiet">Key</Tag>} /> : <Ident>{name}</Ident>), meta: { width: "minmax(130px, 1fr)" } }),
  field.accessor("type", { header: "Type", enableSorting: false, cell: ({ row: { original: { type, enum: values, references, nullable } } }) => (references ? <Name of={{ is: "table", name: references.table }} bare /> : <span title={values?.join(", ")}>{`${typeOf(type)}${nullable ? ", or null" : ""}`}</span>), meta: { width: "minmax(120px, 0.9fr)" } }),
];

type Link = About["links"][number];
const link = columnsOf<Link>();
const LINKS: Columns<Link> = [
  link.accessor("table", { header: "Table", enableSorting: false, cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(130px, 1fr)" } }),
  link.accessor("column", { header: "Column", enableSorting: false, cell: (cell) => <Ident>{cell.getValue()}</Ident>, meta: { width: "minmax(120px, 0.9fr)", waits: "word" } }),
];

/** What stands on the page of a table, for the next time it waits. */
type Plan = { figures: FigureToCome[]; tag: boolean; columns: boolean; links: boolean; indexes: boolean; ruled: boolean };
const FIRST: Plan = { figures: [{ id: "rows", label: "Rows" }, { id: "size", label: "Size" }, { id: "reads", label: "Reads a minute", trend: true }, { id: "writes", label: "Writes a minute", trend: true }], tag: false, columns: true, links: false, indexes: true, ruled: true };

function figuresOf({ reads, writes, share: part, series, about }: TablePage, period: readonly [number, number]): Figure[] {
  return [
    ...(about ? [{ id: "rows", label: "Rows", value: count(about.rows), note: about.rows >= 1000 ? "estimated" : undefined }, { id: "size", label: "Size", value: onDisk(about.bytes), note: about.indexed ? `${onDisk(about.indexed)} of indexes` : undefined }] : []),
    { id: "reads", ...pace("Reads", reads, period), trend: series.reads.slice(0, -1) },
    { id: "writes", ...pace("Writes", writes, period), trend: series.writes.slice(0, -1) },
    ...(about ? [] : [{ id: "share", label: "Share of the database", value: share(part) }]),
  ];
}
export const worstOf = ({ queries }: Pick<TablePage, "queries">) => queries.find(({ fault }) => statementWrong(fault));
const planOf = (page: TablePage, period: readonly [number, number]): Plan => ({
  figures: toCome(figuresOf(page, period)), tag: worstOf(page) !== undefined, columns: page.about !== null || page.away, links: Boolean(page.about?.links.length), indexes: Boolean(page.about?.indexes.length), ruled: Boolean(page.about?.indexes.some(({ note }) => note)),
});

const useTablePlan = (page: TablePage | undefined) => { const { from, to } = useScope(); return usePlan("table", page && planOf(page, [from, to]), FIRST); };

/** The same over its overview, its rows and a place to ask it: they are its `tabs`. */
export function TableHeader({ name, page, tabs }: { name: string; /** Left out while it is on its way. */ page?: TablePage; tabs: ReactNode }) {
  const { from, to } = useScope();
  const plan = useTablePlan(page);
  const worst = page && worstOf(page);
  return (
    <ObjectHeader kind="database" tone={worst ? "bad" : undefined} name={name} mono tag={page ? worst && <StatementTag fault={worst.fault} /> : plan.tag && <Hole w={48} />} tabs={tabs}
      facts={page ? <Figures label="This table" figures={figuresOf(page, [from, to])} /> : <Figures label="This table" waiting figures={plan.figures} />} />
  );
}

/** How it is used on the left, what it is made of on the right. */
export function TableOverview({ page }: { /** Left out while it is on its way. */ page?: TablePage }) {
  const open = useOpen();
  const narrow = useNarrow();
  const plan = useTablePlan(page);
  const { queries, about } = page ?? {};
  return (
    <Split label="What it is made of" rail={plan.columns ? (
      <>
        <Block kind="database" title="Columns" meta={about && count(about.columns.length)}>{page?.away ? <Empty>Your app's database does not answer</Empty> : <Table label="Columns" fit bare columns={FIELDS} rows={about?.columns} rowId={({ name }) => name} empty="" />}</Block>
        {plan.links && <Block kind="database" title="Pointed at by" meta={about && count(about.links.length)}><Table label="Pointed at by" fit columns={LINKS} rows={about?.links} rowId={({ table, column }) => `${table}.${column}`} onOpen={(id) => open({ is: "table", name: id.split(".")[0]! })} empty="" /></Block>}
      </>
    ) : null}>
      <Block kind="find" title="Queries on it" meta={queries && count(queries.length)}><Table label="Queries on it" fit columns={statementColumns(Math.max(0, ...(queries ?? []).map(({ share }) => share)), narrow, true)} rows={queries} rowId={({ hash }) => hash} onOpen={(hash) => open({ is: "query", hash })} isBad={({ fault }) => statementWrong(fault)} empty="No query in this period" /></Block>
      {plan.indexes && <Block kind="key" title="Indexes" meta={about && count(about.indexes.length)}><Table label="Indexes" fit columns={indexesOf(plan.ruled)} rows={about?.indexes} rowId={({ name }) => name} empty="" /></Block>}
    </Split>
  );
}
