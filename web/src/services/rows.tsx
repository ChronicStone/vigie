import { useInfiniteQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import type { TablePage } from "@server/api/tables.ts";
import { tableRowsFn } from "@web/fns/tables.ts";
import { errorText, lastOf, useFn } from "@web/lib/api.ts";
import { exported } from "@web/lib/csv.ts";
import { clock, count, day } from "@web/lib/say.ts";
import { type Address, toOf } from "@web/lib/subject.ts";
import { Go } from "@web/lib/go.tsx";
import { Bar, Block, Button, Chip, Code, type Columns, columnsOf, CopyButton, Empty, Field, FormDialog, Hole, Ident, Line, Lines, Pairs, Read, Select, Split, Table, Unmatched, usePlan } from "../kit/index.ts";
import { useTyped } from "../shell/typed.ts";

export type Filter = { column: string; op: string; value?: string };
export type RowsSearch = { q?: string; where?: Filter[]; sort?: string; asc?: true; row?: string };
type About = NonNullable<TablePage["about"]>;
type Column = About["columns"][number];
type Row = Record<string, unknown>;

const PAGE = 200;
const NONE = new Set(["null", "not_null", "true", "false", "empty", "not_empty"]);
const EMPTY = [["null", "is null"], ["not_null", "is not null"]] as const;
const OPS: Record<string, readonly (readonly [op: string, says: string])[]> = {
  text: [["eq", "is"], ["neq", "is not"], ["contains", "has"], ["not_contains", "has not"], ["starts", "starts with"], ["ends", "ends with"], ["in", "is one of"], ["not_in", "is none of"], ["empty", "is empty"], ["not_empty", "is not empty"], ...EMPTY],
  uuid: [["eq", "is"], ["neq", "is not"], ["in", "is one of"], ...EMPTY],
  enum: [["eq", "is"], ["neq", "is not"], ["in", "is one of"], ["not_in", "is none of"], ...EMPTY],
  number: [["eq", "is"], ["neq", "is not"], ["gt", "is over"], ["gte", "is at least"], ["lt", "is under"], ["lte", "is at most"], ["between", "is between"], ["in", "is one of"], ...EMPTY],
  time: [["gt", "is after"], ["lt", "is before"], ["between", "is between"], ...EMPTY],
  bool: [["true", "is true"], ["false", "is false"], EMPTY[0]],
  json: [["json_contains", "contains"], ["json_has", "has the key"], ...EMPTY],
};
const opsOf = ({ kind }: Column) => OPS[kind] ?? OPS.text!;
const SAYS = new Map(Object.values(OPS).flat());

function said(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (value instanceof Date) return `${day(value.getTime())}, ${clock(value.getTime(), "second")}`;
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}
/** What a column is, as much as its place needs before its rows are here. */
type Shape = Pick<Column, "name" | "kind"> & { primary: boolean; points: boolean };
const shapeOf = ({ name, kind, primary, references }: Column): Shape => ({ name, kind, primary: Boolean(primary), points: Boolean(references) });
const Said = ({ value, column: { kind, primary, points } }: { value: unknown; column: Shape }) => (value === null || value === undefined ? <Read as="json">null</Read> : primary || points || kind === "uuid" || kind === "json" ? <Ident>{said(value)}</Ident> : said(value));

const cell = columnsOf<Row>();
const isAmount = ({ kind, primary, points }: Shape) => kind === "number" && !primary && !points;
const WIDTH: Record<string, string> = { number: "minmax(112px, 0.6fr)", bool: "minmax(96px, 0.5fr)", time: "minmax(196px, 0.8fr)", uuid: "minmax(300px, 1fr)", enum: "minmax(128px, 0.6fr)", json: "minmax(260px, 1.4fr)" };
const columnsFor = (columns: readonly Shape[]): Columns<Row> =>
  columns.map((column) => cell.accessor((row) => said(row[column.name]), { id: column.name, header: column.name, cell: ({ row: { original } }) => <span title={original[column.name] === null ? undefined : said(original[column.name])}><Said value={original[column.name]} column={column} /></span>, meta: { width: WIDTH[column.kind] ?? "minmax(180px, 1fr)", ...(isAmount(column) && { align: "end" as const }) } }));

/** What its rows and one of them look like, for the next time they wait. The first time nobody knows its columns: they have a place, and no name. */
type Plan = { columns: Shape[]; links: boolean };
const FIRST: Plan = { columns: ["uuid", "text", "enum", "number", "time"].map((kind, at) => ({ name: " ".repeat(at + 1), kind: kind as Column["kind"], primary: at === 0, points: false })), links: false };

/** The rows of a table of the application, two hundred at a time. */
export function RowsOf({ table, about, search, step, set }: { table: string; /** Left out while it is on its way. */ about: About | undefined; search: RowsSearch; /** What the reader did, for Back. */ step: (patch: RowsSearch) => void; set: (patch: RowsSearch) => void }) {
  const { q = "", where = [], sort, asc, row } = search;
  const { columns, links } = usePlan(`rows ${table}`, about && { columns: about.columns.map(shapeOf), links: about.links.length > 0 }, FIRST);
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useTyped(q, "row");

  const wanted = { table, where, find: q || undefined, sort, desc: !asc };
  const { data, error, refetch, hasNextPage, isFetchingNextPage, fetchNextPage } = useInfiniteQuery({
    queryKey: ["table-rows", wanted],
    initialPageParam: 0,
    queryFn: ({ pageParam, signal }) => tableRowsFn({ data: { ...wanted, limit: PAGE, offset: pageParam }, signal }),
    getNextPageParam: (last, pages) => (last.rows.length < PAGE ? undefined : pages.length * PAGE),
    placeholderData: lastOf(["table-rows", wanted], ["sort", "desc"]),
    refetchOnWindowFocus: false,
  });
  const keys = useMemo(() => columns.filter(({ primary }) => primary).map(({ name }) => name), [columns]);
  // Rows that came between two pages push the others down: none is drawn twice.
  const rows = useMemo(() => {
    if (!data || !about) return undefined;
    const seen = new Set<string>();
    return data.pages.flatMap(({ rows }) => rows as Row[]).map((row, i): Row => ({ ...row, "#": keys.length ? keys.map((key) => said(row[key])).join(" ") : String(i) })).filter((row) => !seen.has(row["#"] as string) && seen.add(row["#"] as string));
  }, [data, about, keys]);
  const drawn = useMemo(() => columnsFor(columns), [columns]);
  const total = data?.pages[0]?.count;
  const here = rows?.find((each) => each["#"] === row) ?? rows?.[0];
  const narrowed = Boolean(q || where.length);
  return (
    <Split label="This row" open={open && here !== undefined} onClose={() => setOpen(false)} rail={here && about ? <OneRow key={here["#"] as string} table={table} about={about} row={here} /> : rows || error ? null : <RowToCome columns={columns} links={links} />}>
      <Block list title={`Rows of ${table}`}>
        <Bar end={rows && rows.length > 0 && <Button onClick={() => exported({ rows, columns: about!.columns }, table)}>{total == null || total <= rows.length ? `Export ${count(rows.length)}` : `Export ${count(rows.length)} of ${count(total)}`}</Button>}>
          <Field label={`Find in ${table}`} hideLabel icon="search" type="search" placeholder={`Find in ${table}`} shortcut="/" value={text} onValueChange={(next: string) => setText(next)} />
          {where.map((one, i) => <Chip key={`${one.column} ${one.op} ${one.value}`} onRemove={() => step({ where: where.length > 1 ? where.filter((_, at) => at !== i) : undefined, row: undefined })}>{[one.column, SAYS.get(one.op) ?? one.op, one.value].filter(Boolean).join(" ")}</Chip>)}
          <Button icon="plus" onClick={() => setAdding(true)}>Filter</Button>
        </Bar>
        {error && !rows ? <Empty action={<Button icon="retry" onClick={() => void refetch()}>Try again</Button>}>{errorText(error)}</Empty> : (
          <Table label={`Rows of ${table}`} onEnd={() => { if (hasNextPage && !isFetchingNextPage) void fetchNextPage(); }} columns={drawn} rows={rows} rowId={(each) => each["#"] as string} selected={here?.["#"] as string | undefined} onSelect={(id) => { set({ row: id }); setOpen(true); }}
            sort={sort ? { column: sort, desc: !asc } : undefined} onSort={(next) => step({ sort: next?.column, asc: next && !next.desc ? true : undefined, row: undefined })}
            empty={narrowed ? <Unmatched text={text.trim()} onClear={() => { setText(""); set({ q: undefined, where: undefined, row: undefined }); }} /> : <Empty kind="database">This table is empty</Empty>} />
        )}
      </Block>
      {adding && about && <AddFilter columns={about.columns} onClose={() => setAdding(false)} onAdd={(next) => { step({ where: [...where, next], row: undefined }); setAdding(false); }} />}
    </Split>
  );
}

const HINT: Record<string, string> = { between: "From, to", in: "One, another", not_in: "One, another", json_contains: '{"colour": "ink"}', json_has: "colour" };
function AddFilter({ columns, onAdd, onClose }: { columns: readonly Column[]; onAdd: (filter: Filter) => void; onClose: () => void }) {
  const [name, setName] = useState((columns.find(({ kind }) => kind === "enum") ?? columns[0]!).name);
  const column = columns.find((one) => one.name === name)!;
  const [op, setOp] = useState(opsOf(column)[0]![0]);
  const [value, setValue] = useState("");
  const [asked, setAsked] = useState(false);
  const lone = NONE.has(op);
  const listed = column.enum && (op === "eq" || op === "neq") ? column.enum : null;
  const chosen = listed ? (listed.includes(value) ? value : listed[0]!) : value.trim();
  const add = () => { if (lone || chosen) onAdd({ column: name, op, ...(!lone && { value: chosen }) }); else setAsked(true); };
  return (
    <FormDialog kind="find" title="Filter" save="Show these rows" onSave={add} onClose={onClose}>
      <Select label="Column" options={columns.map(({ name }) => ({ value: name, label: name }))} value={name} onChange={(next) => { setName(next); setOp(opsOf(columns.find((one) => one.name === next)!)[0]![0]); setValue(""); }} />
      <Select label="Condition" options={opsOf(column).map(([value, label]) => ({ value, label }))} value={op} onChange={setOp} />
      {!lone && (listed ? <Select label="Value" options={listed.map((one) => ({ value: one, label: one }))} value={chosen} onChange={setValue} /> : <Field label="Value" value={value} placeholder={HINT[op] ?? (column.kind === "time" ? "2026-12-24 18:00" : undefined)} error={asked && !chosen && "Write a value"} onValueChange={(next: string) => setValue(next)} />)}
    </FormDialog>
  );
}

/** Whole, with what it points to and what points to it. */
function OneRow({ table, about: { columns, links }, row }: { table: string; about: About; row: Row }) {
  const plain = columns.filter(({ kind }) => kind !== "json");
  const trees = columns.filter(({ kind, name }) => kind === "json" && row[name] !== null && row[name] !== undefined);
  const { "#": key, ...whole } = row;
  const at = (to: string, column: string, value: unknown): Address => ({ to: toOf({ is: "table", name: to }).to, search: { view: "rows", where: [{ column, op: "eq", value: String(value) }] } });
  return (
    <>
      <Block kind="database" title={<Ident>{`${table} ${key as string}`}</Ident>} actions={<CopyButton kind="quiet" text={JSON.stringify(whole, null, 2)} />}>
        <Pairs rows={plain.map((column) => [column.name, column.references && row[column.name] !== null ? <Go {...at(column.references.table, column.references.column, row[column.name])}><Ident>{`${column.references.table} ${said(row[column.name])}`}</Ident></Go> : <Said value={row[column.name]} column={shapeOf(column)} />] as const)} />
      </Block>
      {links.length > 0 && <Block kind="find" title="Points here"><Lines label="Points here">{links.slice(0, 12).map(({ table: from, column, to }) => <Pointing key={`${from}.${column}`} from={from} column={column} value={String(row[to])} at={at(from, column, row[to])} />)}</Lines></Block>}
      {trees.map(({ name }) => <Block key={name} kind="file" title={<Ident>{name}</Ident>}><Code lang="json">{JSON.stringify(typeof row[name] === "string" ? parsed(row[name]) : row[name], null, 2)}</Code></Block>)}
    </>
  );
}
const RowToCome = ({ columns, links }: Plan) => (
  <>
    <Block kind="database" title={<Hole w={180} />}><Pairs waiting={columns.filter(({ kind }) => kind !== "json").map(({ name }) => name)} /></Block>
    {links && <Block kind="find" title="Points here"><Lines label="Points here" waiting /></Block>}
  </>
);
const parsed = (text: string): unknown => { try { return JSON.parse(text); } catch { return text; } };

/** How many rows of another table point at this one. None is said too, and then there is nothing to open. */
function Pointing({ from, column, value, at }: { from: string; column: string; value: string; at: Address }) {
  const { data } = useFn(tableRowsFn, { table: from, where: [{ column, op: "eq", value }], limit: 1 }, { staleTime: 60_000, refetchInterval: false });
  const n = data?.count;
  const said = { name: from, note: column, figure: n == null ? undefined : count(n) };
  return n ? <Line {...said} to={at} /> : <Line {...said} />;
}
