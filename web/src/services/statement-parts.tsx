import { useState } from "react";
import type { StatementPage } from "@server/api/statements.ts";
import { useOpen } from "@web/lib/go.tsx";
import { count, rate } from "@web/lib/say.ts";
import { Amount, Block, Button, Code, columnsOf, CopyButton, Hole, Ident, Name, Pairs, Table, withUnit, type Columns } from "../kit/index.ts";
import { Lines, linesOf } from "./lines.tsx";
import { askerOf } from "./said.ts";
import { cutOf } from "./tidy-sql.ts";

/** How long each block about a statement is: what a wait draws. */
export type Around = { sql: number; isPlaced: boolean; places: number[]; callers: number };
export const AROUND: Around = { sql: 7, isPlaced: false, places: [], callers: 2 };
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
