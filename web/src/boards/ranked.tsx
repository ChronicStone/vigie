import { useMemo } from "react";
import type { ListRow, Meaning } from "@server/boards/draw.ts";
import type { Tile } from "../../../server/boards/board.ts";
import { capital } from "../../../server/lib/asked.ts";
import { share as shareOf } from "@web/lib/say.ts";
import { thingOf } from "@web/lib/subject.ts";
import { measureName } from "@web/lib/spoken.ts";
import { type Columns, columnsOf, nameWidth, Read, Table, ThingMenu } from "../kit/index.ts";
import { writerOf } from "../question/figures.ts";
import css from "./board.module.css";

const column = columnsOf<ListRow>();
const NONE: Meaning = {};
/** How wide a letter is when it is not one of code, and the margins of a name with the bit of air after it. */
const [LETTER, AIR] = [7.4, 40];
/** The room of a row's menu. */
const ACTS = 42;

/** The first ones: a bar behind each name for a top list, columns with heads for a table. Where the names have no room beside their figures, each figure goes under its name. `rows` left out: they are on their way. */
export function Ranked({ tile, rows, means = NONE, by = "Name", w, still = false }: { tile: Tile; rows?: ListRow[]; means?: Meaning; by?: string; w: number; /** A copy: nothing in it leads elsewhere. */ still?: boolean }) {
  const isTop = tile.as === "top";
  const fields = "ask" in tile ? tile.ask.by : undefined;
  const columns = useMemo((): Columns<ListRow> => {
    const write = writerOf(means);
    const as = /quer|statement/i.test(by) ? "sql" as const : undefined;
    const head = "ask" in tile ? capital(measureName(tile.ask).split(", ").at(-1)!) : "Value";
    const long = Math.max(0, ...(rows ?? []).map(({ label }) => nameWidth(label, as) ?? label.length * LETTER));
    const wide = isTop ? Math.max(56, ...(rows ?? []).map(({ value }) => write(value).length * 9 + 40)) : 104;
    const shares = !isTop && (rows ?? []).some(({ share }) => share !== undefined);
    // On a phone too, a figure stays on the line of its name where both have room.
    const isOver = long + AIR + wide + (shares ? 72 : 0) + ACTS > w;
    return [
      column.accessor("label", { header: by, cell: (cell) => <span title={cell.getValue()}><Read as={as}>{cell.getValue()}</Read></span>, meta: { width: `minmax(${Math.max(96, Math.min(Math.ceil(long) + AIR, w - 1))}px, 1fr)`, phone: isOver ? "over" : "minmax(0, 1fr)" } }),
      column.accessor(({ value }) => value ?? -1, { id: "value", header: head, cell: ({ row }) => write(row.original.value), meta: { width: `${Math.ceil(wide)}px`, align: "end", phone: isOver ? "minmax(0, 1fr)" : `${Math.ceil(wide)}px` } }),
      ...(shares ? [column.accessor(({ share }) => share ?? 0, { id: "share", header: "Share", cell: ({ row: { original: { share } } }) => <span className={css.muted}>{share === undefined ? "" : shareOf(share, "short")}</span>, meta: { width: "72px", align: "end" as const, phone: "72px" } })] : []),
    ];
  }, [tile, isTop, means, by, rows, w]);
  const most = Math.max(...(rows ?? []).map(({ value }) => value ?? 0)) || 1;
  const things = useMemo(() => new Map((rows ?? []).flatMap(({ id }) => { const thing = thingOf(fields ?? [], id); return thing ? [[id, thing] as const] : []; })), [rows, fields]);
  return (
    <div className={css.scroll}>
      <Table label={tile.title || "Chart"} bare={isTop} columns={columns} rows={rows} rowId={({ id }) => id} share={isTop ? ({ value }) => (value ?? 0) / most : undefined} isBad={isTop ? ({ bad }) => bad : undefined}
        actions={!still && things.size > 0 ? ({ id }) => things.has(id) && <ThingMenu of={things.get(id)!} /> : undefined} empty="None in this period" />
    </div>
  );
}
