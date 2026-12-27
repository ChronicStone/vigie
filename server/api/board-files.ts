import type { PeriodJson } from "../../sdk/json/index.ts";
import { type Board, newId, type Tile, tilesOf, without } from "../boards/board.ts";
import { draw } from "../boards/draw.ts";
import type { Doc } from "../boards/steps.ts";
import { halvesOf, withOther } from "../lib/two.ts";
import { asCaller } from "./caller.ts";
import { everyBoard } from "./boards.ts";
import { dashboard, saveDashboard } from "./dashboards.ts";
import { type Actor, HttpError } from "./http.ts";
import { expanded, isMade, madeMetric, madeMetrics, type MadeMetric, saveMetric } from "./made-metrics.ts";

/** A dashboard as a file: what it shows, and the metrics made on screen that it needs. It goes in git, to another project, or to another Vigie. */
export type BoardFile = Board & { vigie: "dashboard"; title: string; period?: PeriodJson; phone?: string[]; metrics?: (Pick<MadeMetric, "id" | "label" | "ask"> & { description?: string })[] };

export function exported(id: string): BoardFile {
  const { title, sheet, tiles, period, phone } = dashboard(id);
  const used = new Set(Object.values(tiles).flatMap((tile) => ("ask" in tile ? halvesOf(tile.ask).map(({ from }) => from).filter(isMade) : [])));
  const metrics = [...used].flatMap((name) => { const made = madeMetric(name); return made ? [{ id: made.id, label: made.label, ask: made.ask, ...(made.description && { description: made.description }) }] : []; });
  return { vigie: "dashboard", title, ...(period && { period }), sheet, tiles, ...(phone && { phone }), ...(metrics.length && { metrics }) };
}

/** A new dashboard from a file. A metric that is here already, under the same name and with the same question, is that one. */
export function imported({ title, sheet, tiles, period, phone, metrics = [] }: BoardFile, by: Actor) {
  const here = madeMetrics();
  const ids = new Map(metrics.map(({ id, label, description, ask }) => {
    const same = here.find((one) => one.label.toLowerCase() === label.toLowerCase());
    if (same && JSON.stringify(same.ask) === JSON.stringify(ask)) return [id, same.id];
    return [id, saveMetric({ label: same ? free(label, here) : label, description, ask }, by).id];
  }));
  const renamed = <H extends { from: string }>(half: H): H => ({ ...half, from: ids.get(half.from) ?? half.from });
  const named = (tile: Tile): Tile => ("ask" in tile ? { ...tile, ask: withOther(renamed(tile.ask), renamed) } : tile);
  return saveDashboard({ title, board: { sheet, tiles: Object.fromEntries(Object.entries(tiles).map(([id, tile]) => [id, named(tile)])) }, period, phone }, by);
}
const free = (label: string, here: readonly MadeMetric[]) => { for (let n = 2; ; n++) if (!here.some((one) => one.label.toLowerCase() === `${label} ${n}`.toLowerCase())) return `${label} ${n}`; };

/** The charts that would have nothing to draw there, by their names: said before the copy is made. */
export async function emptyThere({ id, project, env, from, to }: { id: string; project: string; env: string; from: number; to: number }, by: Actor): Promise<string[]> {
  const { metrics = [], ...file } = exported(id);
  const asks = new Map(metrics.map((one) => [one.id, one]));
  return asCaller(by, project, async () => {
    const empty: string[] = [];
    // One at a time: the other project has its own people to answer.
    for (const tile of tilesOf(file)) {
      const seen: Tile = "ask" in tile ? { ...tile, ask: expanded(tile.ask, (from) => asks.get(from)) } : tile;
      const { drawing } = await draw(seen, { env, from, to }, by, 24).catch(() => ({ drawing: { is: "nothing" as const } }));
      if (drawing.is === "nothing" || drawing.is === "wrong") empty.push(tile.title || "Chart");
    }
    return empty;
  });
}
export const copyTo = ({ id, project }: { id: string; project: string }, by: Actor) => { const file = exported(id); return asCaller(by, project, () => imported(file, by)); };

/** One from code, or one that comes with Vigie, to change on screen: its charts, without what only code can show. */
export async function copyToEdit({ to }: { to: string }, by: Actor) {
  const found = (await everyBoard()).find((each) => each.to === to);
  if (!found) throw new HttpError(404, "This dashboard does not exist.");
  const { sheet, tiles } = without(found, (tile) => "sql" in tile && !tile.sql);
  if (!sheet.length) throw new HttpError(409, "It has no chart that can be changed on screen.");
  // Two dashboards made from the same one are two: their charts are not the same ones.
  const ids = new Map(Object.keys(tiles).map((id) => [id, newId()]));
  const renamed = JSON.parse(JSON.stringify(sheet), (key, value: unknown) => (key === "node" && typeof value === "string" ? ids.get(value) : value)) as Doc["sheet"];
  return saveDashboard({ title: found.title, board: { sheet: renamed, tiles: Object.fromEntries(Object.entries(tiles).map(([id, tile]) => [ids.get(id)!, { ...tile, id: ids.get(id)! }])) }, period: found.period }, by);
}
