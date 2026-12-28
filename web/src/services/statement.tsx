import type { StatementFault, StatementPage, StatementRow } from "@server/api/statements.ts";
import { useOpen } from "@web/lib/go.tsx";
import { at, count, figure, length, rate, share, size } from "@web/lib/say.ts";
import type { Subject } from "@web/lib/subject.ts";
import { Block, Code, columnsOf, Compared, CopyButton, Hole, Ident, Measure, Name, sqlLines, StepArea, Table, Tag, type Columns } from "../kit/index.ts";
import { Lines, linesOf } from "./route.tsx";
import { shortSql, tidySql } from "./sql.ts";
import { newAt } from "./plan.ts";

/** 1.4 ms and 38.7 s: under ten, the digit after the point is half of the answer. */
export const ran = (ms: number) => (ms >= 1 && ms < 9.95 ? `${count(ms)} ms` : length(ms));
/** "37 MB", "8 KB": a size on disk needs no tenth over ten. */
export const onDisk = (bytes: number) => size(bytes).replace(/^(\d{2,})\.\d/, "$1");

/** A share never goes over the whole. The scale stops there once it comes near, and stays close to the curve before. */
export const wholeOf = (shares: readonly (number | null)[]) => (shares.some((share) => share !== null && share > 0.4) ? 1 : undefined);

export const queryOf = ({ hash, statement }: Pick<StatementRow, "hash" | "statement">) => ({ is: "query", hash, name: shortSql(statement) }) satisfies Subject;
/** Who asked for it: a job, or a route by its method and its path. */
export function askerOf({ entry, job }: { entry: string; job: boolean }): Subject {
  if (job) return { is: "job", name: entry };
  const [method = "", ...route] = entry.split(" ");
  return { is: "route", method, route: route.join(" ") };
}

function said(fault: StatementFault) {
  switch (fault.kind) {
    case "failing": return `${count(fault.n)} failed`;
    case "queries": return `${count(fault.n)} times`;
    case "slower": return `${figure(fault.times, "x")} slower`;
    case "stuck": return `Up to ${length(fault.took)}`;
  }
}
/** Slow and stuck are words. Red is for what is broken now. */
export const statementWrong = (fault: StatementFault | null) => fault?.kind === "failing" || fault?.kind === "queries";
export const StatementTag = ({ fault }: { fault: StatementFault | null }) => (fault ? <Tag tone={statementWrong(fault) ? "bad" : "quiet"}>{said(fault)}</Tag> : null);

const one = columnsOf<StatementRow>();
/** `faults`: a phone has room for one figure, and this list is about what is wrong. */
export const statementColumns = (top: number, narrow = false, faults = false): Columns<StatementRow> => [
  one.accessor("statement", { header: "Query", enableSorting: false, cell: ({ row: { original } }) => <Name of={queryOf(original)} plain bare after={original.fault && !narrow ? <StatementTag fault={original.fault} /> : undefined} />, meta: { width: "minmax(240px, 1fr)", phone: "minmax(180px, 1fr)" } }),
  one.accessor("perMinute", { header: "Calls/min", cell: (cell) => rate(cell.getValue()), meta: { width: "92px", align: "end", phone: false } }),
  ...(narrow && faults ? [one.display({ id: "wrong", header: "", cell: ({ row: { original: { fault, each } } }) => (fault ? <StatementTag fault={fault} /> : ran(each)), meta: { align: "end", phone: "116px" } })] : []),
  one.accessor("each", { header: "Each", cell: (cell) => ran(cell.getValue()), meta: { width: "84px", align: "end", phone: faults ? false : "84px" } }),
  one.accessor("share", { header: "Of the time", cell: (cell) => <Compared share={cell.getValue() / (top || 1)}>{share(cell.getValue())}</Compared>, meta: { width: "minmax(142px, 0.4fr)", phone: false, waits: "compared" } }),
];

/** The figure that matters for this statement now. */
export function StatementOpening({ one }: { one: StatementPage | undefined }) {
  if (!one) return <><Measure /><StepArea waiting /></>;
  const { fault, born, previous, change, series } = one;
  if (fault?.kind === "failing") return <><Measure value={share(one.failed / one.calls)} label="fail" aside={change?.failing && `since ${at(change.at)}`} /><StepArea values={series.failed.slice(0, -1)} /></>;
  if (fault?.kind === "queries") return <><Measure value={count(fault.n)} label={one.callers[0]?.job ? "times in one run" : "times in one request"} aside={born ? newAt(born.at) : change?.queries ? `was ${count(change.before.queries)}` : `${rate(one.perMinute)} a minute`} /><StepArea values={series.calls.slice(0, -1)} /></>;
  if (fault?.kind === "stuck") return <><Measure value={length(fault.took)} label="the longest" aside={`${count(fault.n)} over a second`} /><StepArea values={series.p95} /></>;
  return <><Measure value={ran(one.each)} label="each" aside={previous && `was ${ran(previous.each)}`} /><StepArea values={series.each} /></>;
}

/** How long each block about a statement is: what a wait draws. */
export type Around = { sql: number; places: number[]; callers: boolean };
export const AROUND: Around = { sql: 5, places: [], callers: true };
const readable = (statement: string) => sqlLines(tidySql(statement));
const MOST_PLACES = { short: 1, whole: 2 };
export const aroundOf = ({ statement, places, callers }: StatementPage, short = false): Around => ({ sql: readable(statement).split("\n").length, places: places.slice(0, short ? MOST_PLACES.short : MOST_PLACES.whole).map(({ source }) => (source ? linesOf(source, short) : 0)), callers: callers.length > 0 });

export function Sql({ statement, lines }: { /** Left out while it is on its way. */ statement: string | undefined; lines: number }) {
  return <Block kind="database" title="SQL" actions={statement && <CopyButton kind="quiet" text={statement} />}>{statement ? <Code lang="sql">{readable(statement)}</Code> : <Code lang="sql" waiting={lines} />}</Block>;
}

/** The lines that ask for it, when the app says where a statement comes from. */
export function Places({ one, waiting, short = false }: { one: StatementPage | undefined; waiting: readonly number[]; short?: boolean }) {
  if (!one) return waiting.map((lines, nth) => <Block key={nth} kind="service" title={<Hole w={132} />}>{lines > 0 && <Code lang="ts" waiting={lines} />}</Block>);
  return one.places.slice(0, short ? MOST_PLACES.short : MOST_PLACES.whole).map((place) => {
    const file = `${place.path.split("/").at(-1)}:${place.line}`;
    // A name that would cut the number of the line is left out: the lines below say it.
    return (
      <Block key={`${place.path}:${place.line}`} kind="service" title={<Ident>{file}</Ident>} meta={place.source && file.length + place.name.length > 42 ? undefined : place.name}>
        {place.source && <Lines source={place.source} short={short} />}
      </Block>
    );
  });
}

type Caller = StatementPage["callers"][number];
const caller = columnsOf<Caller>();
const CALLERS: Columns<Caller> = [
  caller.accessor("entry", { header: "From", enableSorting: false, cell: ({ row: { original } }) => <Name of={askerOf(original)} plain bare />, meta: { width: "minmax(140px, 1fr)", waits: "call" } }),
  caller.accessor("times", { header: "Times", enableSorting: false, cell: (cell) => count(cell.getValue()), meta: { width: "72px", align: "end" } }),
  caller.accessor("perMinute", { header: "Per min", enableSorting: false, cell: (cell) => rate(cell.getValue()), meta: { width: "84px", align: "end" } }),
];
export function CalledBy({ one, waiting, most }: { one: StatementPage | undefined; waiting: boolean; most?: number }) {
  const open = useOpen();
  if (one ? !one.callers.length : !waiting) return null;
  return <Block kind="traces" title="Called by"><Table label="Called by" fit most={most} columns={CALLERS} rows={one?.callers} rowId={(each) => each.entry} onOpen={(entry) => open(askerOf(one!.callers.find((each) => each.entry === entry)!))} empty="" /></Block>;
}
