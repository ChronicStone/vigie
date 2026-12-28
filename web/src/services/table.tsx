import type { TablePage } from "@server/api/tables.ts";
import type { ReactNode } from "react";
import { Go, useOpen } from "@web/lib/go.tsx";
import { paceOf } from "@web/lib/rate.ts";
import { count, often, share } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { toOf } from "@web/lib/subject.ts";
import { Block, ButtonLink, type Columns, columnsOf, Empty, type Figure, type FigureToCome, Figures, Hole, Ident, Line, Lines, Meter, Name, ObjectHeader, Parts, Read, Sheet, Table, Tag, ThingMenu, usePlan } from "../kit/index.ts";
import { useNarrow } from "../kit/media.ts";
import { toCome, was } from "./plan.ts";
import { askerOf, onDisk } from "./said.ts";
import { queryOf, StatementTag, statementColumns, statementWrong } from "./statement.tsx";
import { tidySql } from "./tidy-sql.ts";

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
type Plan = { figures: FigureToCome[]; tag: number; acts: boolean; askers: number; columns: boolean; links: boolean; indexes: boolean; ruled: boolean };
const FIRST: Plan = { figures: [{ id: "reads", label: "Reads", trend: true, note: true }, { id: "writes", label: "Writes", trend: true, note: true }, { id: "share", label: "Share of the database", trend: true, note: true }], tag: 0, acts: true, askers: 2, columns: false, links: false, indexes: false, ruled: false };

function figuresOf({ reads, writes, share: part, series, about, previous }: TablePage, period: readonly [number, number]): Figure[] {
  return [
    { id: "reads", ...paceOf("Reads", reads, period, previous?.reads), trend: series.reads.slice(0, -1) },
    { id: "writes", ...paceOf("Writes", writes, period, previous?.writes), trend: series.writes.slice(0, -1) },
    { id: "share", label: "Share of the database", value: share(part), note: previous && share(previous.share) !== share(part) ? was(share(previous.share), share(part)) : undefined, trend: series.share.slice(0, -1) },
    ...(about ? [{ id: "size", label: "Size", value: onDisk(about.bytes), note: `${about.rows >= 1000 ? "about " : ""}${count(about.rows)} rows` }] : []),
  ];
}
export const worstOf = ({ queries }: Pick<TablePage, "queries">) => queries.find(({ fault }) => statementWrong(fault));
const MOST = 8;
const planOf = (page: TablePage, period: readonly [number, number]): Plan => ({
  figures: toCome(figuresOf(page, period)), tag: worstOf(page) ? 72 : 0, acts: page.queries.length > 0, askers: Math.min(MOST, page.callers.length),
  columns: page.about !== null || page.away, links: Boolean(page.about?.links.length), indexes: Boolean(page.about?.indexes.length), ruled: Boolean(page.about?.indexes.some(({ note }) => note)),
});

/** `page` is what the period says, `known` what is known of it anyway: both are left out while it is on its way. */
type Known = { page?: TablePage; known?: TablePage };
function useTablePlan({ page, known }: Known) {
  const { from, to } = useScope();
  const kept = usePlan("table", page && planOf(page, [from, to]), FIRST);
  return known && !page ? planOf(known, [from, to]) : kept;
}

/** The same over its overview, its rows and a place to ask it: they are its `tabs`. */
export function TableHeader({ name, page, known, tabs }: Known & { name: string; tabs: ReactNode }) {
  const { from, to } = useScope();
  const plan = useTablePlan({ page, known });
  const worst = page && worstOf(page);
  // The one that is wrong, or else the one that takes the most.
  const first = worst ?? known?.queries.toSorted((a, b) => b.share - a.share)[0];
  return (
    <ObjectHeader kind="database" tone={worst ? "bad" : undefined} name={name} mono tag={page ? worst && <StatementTag fault={worst.fault} within="request" /> : !known && plan.tag > 0 && <Hole w={plan.tag} as="tag" />}
      menu={known ? <ThingMenu of={{ is: "table", name }} isOpen kind="secondary" /> : "waits"} actions={known ? first && <ButtonLink kind="primary" render={<Go {...toOf(queryOf(first))} />}>Open query</ButtonLink> : plan.acts && <Hole w={98} as="control" />}
      facts={page ? <Figures label="This table" figures={figuresOf(page, [from, to])} /> : <Figures label="This table" waiting figures={plan.figures} />} tabs={tabs} />
  );
}

/** The queries on it, and what it is reached by. Beside them who asks, and what it is made of. */
export function TableOverview({ page, known }: Known) {
  const open = useOpen();
  const narrow = useNarrow();
  const plan = useTablePlan({ page, known });
  const { queries, about } = known ?? {};
  const over = known && !page ? "30 days" : undefined;
  return (
    <Sheet fills>
      <Parts span={8}>
        <Block fills kind="find" title="Queries on it" meta={over ?? (queries && count(queries.length))}><Table label="Queries on it" fit columns={statementColumns(Math.max(0, ...(queries ?? []).map(({ share }) => share)), narrow, "under")} rows={queries} rowId={({ hash }) => hash} onOpen={(hash) => open({ is: "query", hash })} isBad={({ fault }) => statementWrong(fault)} empty="No query in this period" /></Block>
        {plan.indexes && <Block kind="key" title="Indexes" meta={about && `${count(about.indexes.length)}${about.indexed ? `, ${onDisk(about.indexed)}` : ""}`}><Table label="Indexes" fit columns={indexesOf(plan.ruled)} rows={about?.indexes} rowId={({ name }) => name} empty="" /></Block>}
      </Parts>
      <Parts span={4}>
        {plan.askers > 0 && <AskedBy of={known?.callers} many={plan.askers} over={over} />}
        {plan.columns && <Block kind="database" title="Columns" meta={about && count(about.columns.length)}>{known?.away ? <Empty>Your app's database does not answer</Empty> : <Table label="Columns" fit bare columns={FIELDS} rows={about?.columns} rowId={({ name }) => name} empty="" />}</Block>}
        {plan.links && <Block kind="database" title="Pointed at by" meta={about && count(about.links.length)}><Table label="Pointed at by" fit columns={LINKS} rows={about?.links} rowId={({ table, column }) => `${table}.${column}`} onOpen={(id) => open({ is: "table", name: id.split(".")[0]! })} empty="" /></Block>}
      </Parts>
    </Sheet>
  );
}

/** The routes and the jobs that read it or write in it, each with its part of the calls. */
function AskedBy({ of, many, over }: { of: TablePage["callers"] | undefined; many: number; over: string | undefined }) {
  const most = of?.[0]?.part ?? 1;
  return (
    <Block kind="traces" title="Asked by" meta={over}>
      <Lines label="Asked by" waiting={of ? false : many}>{of?.slice(0, MOST).map((one) => <Line key={one.entry} name={<Name of={askerOf(one)} plain bare />} state={<Meter value={one.part} of={most} label={`${share(one.part)} of its calls`} />} figure={<strong>{share(one.part, "short")}</strong>} to={askerOf(one)} />)}</Lines>
    </Block>
  );
}
