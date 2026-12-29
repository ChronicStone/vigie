import { useMemo } from "react";
import { createPortal } from "react-dom";
import type { AskJson } from "../../../sdk/json/index.ts";
import type { ListRow, Meaning } from "@server/boards/draw.ts";
import type { Tile } from "../../../server/boards/board.ts";
import { inKeys } from "../../../server/boards/names.ts";
import { capital } from "../../../server/lib/asked.ts";
import { share as shareOf } from "@web/lib/say.ts";
import { thingOf } from "@web/lib/subject.ts";
import { measureName } from "@web/lib/spoken.ts";
import { type Columns, columnsOf, Compared, Meter, nameWidth, Read, Table, ThingMenu, TwoLines } from "../kit/index.ts";
import { useBlockAside } from "../kit/sheet.tsx";
import { writerOf } from "../question/figures.ts";
import css from "./board.module.css";

const column = columnsOf<ListRow>();
const NONE: Meaning = {};
/** How wide a letter is when it is not one of code, and the margins of a name with the bit of air after it. */
const [LETTER, AIR] = [7.4, 40];
/** The least of a bar that says something. */
const BAR = 76;

/** What the figures of a list are, said once in its header: "requests", "slowest 5%". */
function countedIn(ask: AskJson) {
  if (ask.measure !== "count") return measureName(ask).split(", ").at(-1)!.toLowerCase();
  const { from } = inKeys(ask);
  return from.startsWith("all:") ? from.slice(4) : null;
}

/** The first ones: a bar beside each figure for a top list, or under its name where there is no room, columns with heads for a table. `rows` left out: they are on their way. */
export function Ranked({ tile, rows, means = NONE, by = "Name", w, still = false }: { tile: Tile; rows?: ListRow[]; means?: Meaning; by?: string; w: number; /** A copy: nothing in it leads elsewhere. */ still?: boolean }) {
  const isTop = tile.as === "top";
  const fields = "ask" in tile ? tile.ask.by : undefined;
  const most = Math.max(...(rows ?? []).map(({ value }) => value ?? 0)) || 1;
  const { columns, isPair } = useMemo((): { columns: Columns<ListRow>; isPair: boolean } => {
    const write = writerOf(means);
    const as = /quer|statement/i.test(by) ? "sql" as const : undefined;
    const head = "ask" in tile ? capital(measureName(tile.ask).split(", ").at(-1)!) : "Value";
    const long = Math.max(0, ...(rows ?? []).map(({ label }) => nameWidth(label, as) ?? label.length * LETTER));
    const figure = Math.max(40, ...(rows ?? []).map(({ value }) => write(value).length * 9));
    const name = (label: string) => <span title={label}><Read as={as}>{label}</Read></span>;
    if (isTop && long + AIR + BAR + figure + 40 > w)
      return { isPair: true, columns: [column.accessor("label", { header: by, cell: ({ row: { original: { label, value, bad } } }) => <TwoLines name={name(label)} figure={write(value)} bad={bad} under={<Meter value={value ?? 0} of={most} bad={bad} label={`${label}: ${write(value)}`} />} />, meta: { width: "minmax(0, 1fr)" } })] };
    const wide = isTop ? Math.min(w - long - AIR, 158 + figure + 40) : 104;
    const shares = !isTop && (rows ?? []).some(({ share }) => share !== undefined);
    // On a phone too, a figure stays on the line of its name where both have room.
    const isOver = long + AIR + wide + (shares ? 72 : 0) > w;
    return { isPair: false, columns: [
      column.accessor("label", { header: by, cell: (cell) => name(cell.getValue()), meta: { width: `minmax(${Math.max(96, Math.min(Math.ceil(long) + AIR, w - 1))}px, 1fr)`, phone: isOver ? "over" : "minmax(0, 1fr)" } }),
      column.accessor(({ value }) => value ?? -1, { id: "value", header: head, cell: ({ row: { original: { value, bad } } }) => (isTop ? <Compared share={(value ?? 0) / most} bad={bad}>{write(value)}</Compared> : write(value)), meta: { width: `${Math.ceil(wide)}px`, align: "end", phone: isOver ? "minmax(0, 1fr)" : `${Math.ceil(wide)}px` } }),
      ...(shares ? [column.accessor(({ share }) => share ?? 0, { id: "share", header: "Share", cell: ({ row: { original: { share } } }) => <span className={css.muted}>{share === undefined ? "" : shareOf(share, "short")}</span>, meta: { width: "72px", align: "end" as const, phone: "72px" } })] : []),
    ] };
  }, [tile, isTop, means, by, rows, w, most]);
  const things = useMemo(() => new Map((rows ?? []).flatMap(({ id }) => { const thing = thingOf(fields ?? [], id); return thing ? [[id, thing] as const] : []; })), [rows, fields]);
  const aside = useBlockAside();
  return (
    <div className={css.scroll}>
      {isTop && aside && "ask" in tile && createPortal(<span>{countedIn(tile.ask)}</span>, aside)}
      <Table label={tile.title || "Chart"} bare={isTop} pair={isPair} columns={columns} rows={rows} rowId={({ id }) => id}
        actions={!still && things.size > 0 ? ({ id }) => things.has(id) && <ThingMenu of={things.get(id)!} /> : undefined} empty="None in this period" />
    </div>
  );
}
