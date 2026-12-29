import { useMemo, type ReactNode } from "react";
import type { Drawn, Meaning } from "@server/boards/draw.ts";
import type { Tile } from "../../../server/boards/board.ts";
import { boardTileFn } from "@web/fns/boards.ts";
import { useScoped } from "@web/lib/api.ts";
import { moment } from "../kit/chart/format.ts";
import { Ticker, useCursor } from "../kit/index.ts";
import { changed, NOTHING, tickerOf, writerOf } from "./figures.ts";

/** Only what changes the answer: a chart that is moved, renamed or made wider is not asked again. */
const askedOf = (tile: Tile): Tile => ({ ...("sql" in tile ? { sql: tile.sql, unit: tile.unit, tone: tile.tone, format: tile.format } : { ask: tile.ask, against: tile.against }), id: "-", title: "", as: tile.as });
export const useDrawn = (tile: Tile, options?: { enabled?: boolean; staleTime?: number; refetchInterval?: false }) => useScoped(boardTileFn, { tile: useMemo(() => askedOf(tile), [tile]) }, options);

/** "Postgres connections" already says of what: its figures need no unit. */
export const saidOf = (title: string, means: Meaning): Meaning => (means.unit && /^[a-z]{3,}$/i.test(means.unit) && title.toLowerCase().includes(means.unit.toLowerCase()) ? { ...means, unit: undefined } : means);

/** A letter of the figure, one of its name and of what follows that, and the margins with the air between the two. */
const [DIGIT, LETTER, AIR] = [13, 7.6, 44];
/** Its name, how much, against the same time before, and how it moved. Under the cursor of any chart, it says that moment. */
export function Figure({ name, title, drawn, w = 400, room, more }: { name: string; /** The name, as a link. */ title?: ReactNode; /** Left out: it waits. */ drawn: Drawn | undefined; /** How wide its place is: where all its digits have no room, it says €103.4K. */ w?: number; /** There is room for all of a long name. */ room?: boolean; more?: ReactNode }) {
  const cursor = useCursor();
  if (!drawn) return <Ticker name={name || undefined} title={title} room={room} />;
  const { drawing } = drawn;
  if (drawing.is !== "number") return <Ticker name={name} title={title} more={more} says={drawing.is === "wrong" ? drawing.says : NOTHING[drawing.is === "nothing" ? drawing.because : "silent"]} />;
  const { start, step, values, value, change, bad } = drawing;
  const means = saidOf(name, drawn.means);
  const at = cursor !== null && step > 0 ? Math.floor((cursor - start) / step) : -1;
  const isRead = at >= 0 && at < values.length;
  const moved = change !== null && (change === "new" || Math.abs(change) >= 0.005) ? changed(change) : "";
  const whole = writerOf(means)(value);
  const isTight = whole.length * DIGIT + AIR > w;
  const write = (one: number | null) => (isTight && one !== null && means.kind !== "duration" ? tickerOf(means)(one) : writerOf(means)(one));
  const says = write(isRead ? (values[at] ?? null) : value);
  const note = isRead ? moment(start + at * step, step, [start, start + step * values.length], false) : moved;
  return (
    <Ticker name={name} title={title} more={more} room={room} bad={bad} values={values} value={says}
      // Half of a word says nothing: it is there whole beside the name, or it is not.
      note={(name.length + note.length) * LETTER + AIR > w ? "" : note} />
  );
}
