import { useState } from "react";
import type { StatementFault, StatementPage, StatementRow } from "@server/api/statements.ts";
import { useOpen } from "@web/lib/go.tsx";
import { count, figure, length, rate, share, size } from "@web/lib/say.ts";
import type { Subject } from "@web/lib/subject.ts";
import { Amount, Block, Button, Code, columnsOf, CopyButton, Hole, Ident, Meter, Name, Pairs, sqlLines, Table, Tag, withUnit, type Columns } from "../kit/index.ts";
import { Lines, linesOf } from "./route.tsx";
import { shortSql, sqlWithin, tidySql } from "./sql.ts";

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
/** `within`: where there is room, what it repeats in: "31 times in one request". */
export const StatementTag = ({ fault, within }: { fault: StatementFault | null; within?: "request" | "run" }) => (fault ? <Tag tone={statementWrong(fault) ? "bad" : "quiet"}>{fault.kind === "queries" && within ? `${said(fault)} in one ${within}` : said(fault)}</Tag> : null);

/** How much of a statement its row has room for, on its own and beside a tag. */
const LETTERS = { row: 47, tagged: 38, phone: 24 };
const one = columnsOf<StatementRow>();
/** On a phone there is room for one figure. `faults`: this list is about what is wrong, so a fault takes its place. "under": every row has a second line, with its fault and how often it runs. */
export const statementColumns = (top: number, narrow = false, faults: boolean | "under" = false): Columns<StatementRow> => [
  one.accessor("statement", { header: "Query", enableSorting: false, cell: ({ row: { original } }) => <Name of={{ ...queryOf(original), name: sqlWithin(original.statement, narrow ? LETTERS.phone : original.fault ? LETTERS.tagged : LETTERS.row) }} plain bare after={original.fault && !narrow ? <StatementTag fault={original.fault} /> : undefined} />, meta: { width: "minmax(240px, 1fr)", phone: "minmax(180px, 1fr)" } }),
  one.accessor("perMinute", { header: "Calls/min", cell: (cell) => rate(cell.getValue()), meta: { width: "80px", align: "end", phone: false } }),
  ...(narrow && faults === "under" ? [one.display({ id: "under", header: "", cell: ({ row: { original: { fault, perMinute } } }) => <>{fault && <><StatementTag fault={fault} /> </>}{`${rate(perMinute)} /min`}</>, meta: { width: "1fr", phone: "under", quiet: true, waits: "word" } })] : []),
  ...(narrow && faults === true ? [one.display({ id: "wrong", header: "", cell: ({ row: { original: { fault, each } } }) => (fault ? <StatementTag fault={fault} /> : ran(each)), meta: { align: "end", phone: "128px" } })] : []),
  one.accessor("each", { header: "Avg", cell: (cell) => ran(cell.getValue()), meta: { width: "80px", align: "end", phone: faults === true ? false : "84px" } }),
  one.accessor((each) => each.share, { id: "part", header: "", enableSorting: false, cell: (cell) => <Meter value={cell.getValue()} of={top || 1} label="Share of the time of the database" />, meta: { width: "104px", phone: false, waits: "bar" } }),
  one.accessor("share", { header: "DB time", cell: (cell) => <strong>{share(cell.getValue())}</strong>, meta: { width: "76px", align: "end", phone: false } }),
];

/** How long each block about a statement is: what a wait draws. */
export type Around = { sql: number; isPlaced: boolean; places: number[]; callers: number };
export const AROUND: Around = { sql: 7, isPlaced: false, places: [], callers: 2 };
/** So many letters stand on one line of the block: a longer line goes on under itself, and counts for two. */
const WIDE = 50;
/** The first lines of a statement, as many as there is room for. `most` left out: all of it. */
export function cutOf(statement: string, most = Infinity) {
  const all = sqlLines(tidySql(statement)).split("\n");
  const kept: string[] = [];
  let lines = 0;
  for (const line of all) {
    const takes = Math.max(1, Math.ceil(line.length / WIDE));
    if (kept.length && lines + takes > most) break;
    kept.push(line);
    lines += takes;
  }
  const isCut = kept.length < all.length;
  return { lines: Math.min(lines, most), isCut, text: `${kept.join("\n")}${isCut ? " \u2026" : ""}` };
}
/** As many lines, and as many who call it, as end with the lists beside them. */
const MOST = { lines: 14, callers: 3 };
export const aroundOf = ({ statement, places, callers }: StatementPage): Around => ({ sql: cutOf(statement, MOST.lines).lines, isPlaced: places.length > 0, places: places.flatMap(({ source }) => (source ? [linesOf(source, false)] : [])), callers: Math.min(MOST.callers, callers.length) });

type Placed = StatementPage["places"][number];
const fileOf = ({ path, line }: Placed) => `${path.split("/").at(-1)}:${line}`;

/** What it says, under the line of the app that says it. A long one is cut, and unfolds in place. */
export function Sql({ one, plan }: { /** Left out while it is on its way. */ one: StatementPage | undefined; plan: Around }) {
  const [isWhole, setWhole] = useState(false);
  const cut = one && cutOf(one.statement, MOST.lines);
  const [place] = one?.places ?? [];
  return (
    <Block fills kind="database" title="SQL" actions={one ? <>{cut?.isCut && <Button onClick={() => setWhole(!isWhole)}>{isWhole ? "Show less" : "Show all"}</Button>}<CopyButton text={one.statement} /></> : <Hole w={56} as="control" />}>
      {place ? <Pairs rows={[[place.name || "Called at", <Ident key="file">{fileOf(place)}</Ident>]]} /> : !one && plan.isPlaced && <Pairs waiting={["Called at"]} />}
      {cut ? <Code lang="sql">{isWhole ? cutOf(one.statement).text : cut.text}</Code> : <Code lang="sql" waiting={plan.sql} />}
    </Block>
  );
}

/** The lines of the app that ask for it, when it says where a statement comes from. */
export function Places({ one, waiting }: { one: StatementPage | undefined; waiting: readonly number[] }) {
  if (!one) return waiting.map((lines, nth) => <Block key={nth} span={waiting.length > 1 ? 6 : 12} kind="service" title={<Hole w={132} />}><Code lang="ts" waiting={lines} /></Block>);
  const read = one.places.filter(({ source }) => source);
  return read.map((place) => <Block key={fileOf(place)} span={read.length > 1 ? 6 : 12} kind="service" title={<Ident>{fileOf(place)}</Ident>} meta={fileOf(place).length + place.name.length > 60 ? undefined : place.name}><Lines source={place.source!} short={false} /></Block>);
}

/** `×31`: how often one request ran it. In the red once that is what is wrong. */
export const Again = ({ times, isRepeated }: { times: number; isRepeated: boolean }) => <Amount bad={isRepeated}>{`×${count(times, "short")}`}</Amount>;

type Caller = StatementPage["callers"][number];
const caller = columnsOf<Caller>();
/** `6.2`, and `12K` where it runs in thousands. */
const paceSaid = (perMinute: number) => (perMinute >= 10 ? count(perMinute, "short") : rate(perMinute));
/** Its figures take the room they need, and the name has what is left. */
const roomFor = (least: number, usual: number, said: readonly string[]) => `${least + 9 * Math.max(0, ...said.map(({ length }) => length - usual))}px`;
const callersOf = (rows: readonly Caller[]): Columns<Caller> => [
  caller.accessor("entry", { header: "From", enableSorting: false, cell: ({ row: { original } }) => <Name of={askerOf(original)} plain bare inline />, meta: { width: "minmax(140px, 1fr)", waits: "call" } }),
  caller.accessor("times", { header: "Same request", enableSorting: false, cell: ({ row: { original } }) => <Again {...original} />, meta: { width: roomFor(52, 2, rows.map(({ times }) => count(times, "short"))), align: "end", quiet: true } }),
  caller.accessor("perMinute", { header: "Calls", enableSorting: false, cell: (cell) => <strong>{withUnit(paceSaid(cell.getValue()), "/min")}</strong>, meta: { width: roomFor(88, 3, rows.map(({ perMinute }) => paceSaid(perMinute))), align: "end" } }),
];
export function CalledBy({ one, plan }: { one: StatementPage | undefined; plan: Around }) {
  const open = useOpen();
  const [isWhole, setWhole] = useState(false);
  if (one ? !one.callers.length : !plan.callers) return null;
  const isLong = one !== undefined && one.callers.length > MOST.callers;
  return (
    <Block kind="traces" title="Called by" meta={isLong && count(one.callers.length)} actions={isLong && <Button onClick={() => setWhole(!isWhole)}>{isWhole ? "Show less" : "Show all"}</Button>}>
      <Table label="Called by" fit bare first={plan.callers} most={isWhole ? undefined : MOST.callers} columns={callersOf(one?.callers ?? [])} rows={one?.callers} rowId={(each) => each.entry} onOpen={(entry) => open(askerOf(one!.callers.find((each) => each.entry === entry)!))} empty="" />
    </Block>
  );
}
