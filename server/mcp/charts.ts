import { draw } from "../boards/draw.ts";
import type { Tile } from "../boards/board.ts";
import type { Actor, ScopeInput } from "../api/http.ts";
import { iso } from "./period.ts";

const [MOST, MOMENTS] = [12, 12];

/** A chart of a dashboard, as rows an agent can read: the same numbers as on screen, in fewer moments. */
export async function chartAsRows(tile: Tile, scope: ScopeInput, by: Actor) {
  const { drawing, means } = await draw(tile, scope, by, MOMENTS);
  const chart = { says: tile.title, drawnAs: tile.as, ...(means.unit || means.currency ? { in: means.currency ?? means.unit } : means.kind === "duration" && { in: "ms" }), ..."sql" in tile && { sql: tile.sql } };
  switch (drawing.is) {
    case "number": return { ...chart, value: drawing.value };
    case "list": return { ...chart, rows: drawing.rows.slice(0, MOST).map(({ label, value }) => ({ [label]: value })) };
    case "rows": return { ...chart, rows: drawing.rows.slice(0, MOST) };
    case "spread": return { ...chart, usual: drawing.usual, slowest5pc: drawing.slow };
    case "wrong": return { ...chart, problem: drawing.says };
    case "nothing": return { ...chart, nothing: drawing.because };
    default: return { ...chart, rows: drawing.lines[0]!.values.slice(-MOST).map((_, i, last) => { const at = drawing.lines[0]!.values.length - last.length + i; return { at: iso(drawing.start + at * drawing.step), ...Object.fromEntries(drawing.lines.map(({ label, values }) => [label || "value", values[at] ?? null])) }; }) };
  }
}
