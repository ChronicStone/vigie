import type { PeriodJson } from "../../sdk/json/index.ts";
import { type AskTile, type Board, type SqlTile, type Tile } from "./board.ts";
import { leaves, order, place, remove, type Sheet, sized, type Target } from "./sheet.ts";

/**
 * A draft is a saved version and the steps taken since, by its author and by the agents that work for them. What is on
 * screen is always the steps, played on that version. So undoing one, taking back an agent's, or saving after someone
 * else did, is playing them again: without that one, or on another version.
 */
export type Doc = Board & { title: string; period?: PeriodJson; phone?: string[] };

/** Charts that are put somewhere, side by side. `band`: the id of the band they may need, so that a step gives the same board each time it is played. */
export type Put = { tiles: Tile[]; at: Target; band: string; h?: number };
export type Change = { [K in keyof (Omit<AskTile, "id"> & Omit<SqlTile, "id">)]?: (Omit<AskTile, "id"> & Omit<SqlTile, "id">)[K] | null };
/** What a hand, a key or an agent does. Data only: it is stored, sent, and played on a board its author never saw. */
export type Op =
  | { do: "add"; all: Put[] }
  | { do: "move"; ids: string[]; at: Target; band: string }
  | { do: "size"; bands: Sheet }
  /** Only what changes: two people may each change something else of one chart. */
  | { do: "set"; id: string; to: Change }
  | { do: "remove"; ids: string[] }
  | { do: "title"; title: string }
  | { do: "phone"; order: string[] | null }
  /** All of it at once: another version, or a file. */
  | { do: "whole"; board: Board }
  /** These steps are as if they had not been. */
  | { do: "back"; ids: string[] };

export type Step = {
  id: string;
  at: number;
  op: Op;
  /** The agent that did it for the author of the draft. */
  agent?: string;
  /** Why, in the words of the agent. */
  why?: string;
  undone?: true;
  /** More of the same is one step: a name that is typed, a size that is moved with the keys. */
  key?: string;
};

const patched = (tile: Tile, to: Change): Tile => Object.fromEntries(Object.entries({ ...tile, ...to }).filter(([, value]) => value !== null && value !== undefined)) as Tile;

/** null: what it is about is not there any more. */
export function apply(doc: Doc, op: Op): Doc | null {
  switch (op.do) {
    case "add": {
      let next: Doc | null = null;
      for (const { tiles, at, band, h } of op.all) {
        const on: Doc = next ?? doc;
        const ids = tiles.map(({ id }) => id);
        if (ids.some((id) => on.tiles[id])) continue;
        // Beside one that is gone, they still have a place: under all of them. A chart someone made is never lost.
        const sheet = place(on.sheet, ids, at, { band, h }) ?? place(on.sheet, ids, { under: on.sheet.at(-1)?.id ?? null }, { band, h });
        if (sheet) next = { ...on, sheet, tiles: { ...on.tiles, ...Object.fromEntries(tiles.map((tile) => [tile.id, tile])) } };
      }
      return next;
    }
    case "move": {
      const ids = op.ids.filter((id) => doc.tiles[id]);
      const sheet = ids.length ? place(doc.sheet, ids, op.at, { band: op.band, h: heightOf(doc.sheet, ids) }) : null;
      return sheet && { ...doc, sheet };
    }
    case "size": {
      const ids = new Set(doc.sheet.map(({ id }) => id));
      return op.bands.some(({ id }) => ids.has(id)) ? { ...doc, sheet: sized(doc.sheet, op.bands) } : null;
    }
    case "set": {
      const tile = doc.tiles[op.id];
      return tile ? { ...doc, tiles: { ...doc.tiles, [op.id]: patched(tile, op.to) } } : null;
    }
    case "remove": {
      const ids = op.ids.filter((id) => doc.tiles[id]);
      return ids.length ? { ...doc, sheet: remove(doc.sheet, ids), tiles: Object.fromEntries(Object.entries(doc.tiles).filter(([id]) => !ids.includes(id))) } : null;
    }
    case "title": return { ...doc, title: op.title };
    case "phone": { const { phone: _, ...rest } = doc; return op.order ? { ...rest, phone: op.order } : rest; }
    case "whole": return { ...doc, ...op.board };
    case "back": return doc;
  }
}
/** A band that moves as a whole keeps its height. */
const heightOf = (sheet: Sheet, ids: readonly string[]) => sheet.find(({ node }) => leaves(node).join() === ids.join())?.h;

/** Which steps count: not those undone, nor those taken back. */
export function counted(steps: readonly Step[]): Step[] {
  const on = steps.filter(({ undone }) => !undone);
  const back = new Set(on.flatMap(({ op }) => (op.do === "back" ? op.ids : [])));
  return on.filter(({ id }) => !back.has(id));
}
/** The board after these steps, and those that found nothing to change. */
export function play(from: Doc, steps: readonly Step[]): { doc: Doc; lost: Step[] } {
  const lost: Step[] = [];
  let doc = from;
  for (const step of counted(steps)) {
    const next = apply(doc, step.op);
    if (next) doc = next;
    else lost.push(step);
  }
  return { doc, lost };
}

// ── The list of steps ────────────────────────────────────────────────────────────────────────────────────────────────

const isMine = ({ agent }: Step) => agent === undefined;
/** One gesture, one step. Doing something else drops what was undone. */
export function taken(steps: readonly Step[], step: Step): Step[] {
  const kept = isMine(step) ? steps.filter((one) => !(one.undone && isMine(one))) : [...steps];
  const last = kept.at(-1);
  if (step.key === undefined || last?.key !== step.key) return [...kept, step];
  const op: Op = last.op.do === "set" && step.op.do === "set" ? { ...step.op, to: { ...last.op.to, ...step.op.to } } : step.op;
  return [...kept.slice(0, -1), { ...step, op, id: last.id }];
}
/** What changed of a list of steps: each side sends only that, so that a person and an agent write in the same draft. */
export type Difference = { put: Step[]; gone: string[] };
export const between = (was: readonly Step[], now: readonly Step[]): Difference => {
  const had = new Map(was.map((step) => [step.id, step]));
  const has = new Set(now.map(({ id }) => id));
  return { put: now.filter((step) => had.get(step.id) !== step), gone: was.filter(({ id }) => !has.has(id)).map(({ id }) => id) };
};
export function merged(steps: readonly Step[], { put, gone }: Difference): Step[] {
  const next = new Map(put.map((step) => [step.id, step]));
  const out = new Set(gone);
  const had = new Set(steps.map(({ id }) => id));
  return [...steps.filter(({ id }) => !out.has(id)).map((step) => next.get(step.id) ?? step), ...put.filter(({ id }) => !had.has(id))];
}

/** My last step. What an agent did stays: that is taken back, not undone. */
export const lastDone = (steps: readonly Step[]) => steps.findLast((step) => isMine(step) && !step.undone);
export const nextUndone = (steps: readonly Step[]) => steps.find((step) => isMine(step) && step.undone);
const marked = (steps: readonly Step[], id: string | undefined, undone: boolean): Step[] => steps.map((step) => { if (step.id !== id) return step; const { undone: _, ...rest } = step; return undone ? { ...rest, undone: true as const } : rest; });
export const undo = (steps: readonly Step[]) => marked(steps, lastDone(steps)?.id, true);
export const redo = (steps: readonly Step[]) => marked(steps, nextUndone(steps)?.id, false);

/** The charts a step is about. */
export const aboutOf = (op: Op): string[] => (op.do === "add" ? op.all.flatMap(({ tiles }) => tiles.map(({ id }) => id)) : op.do === "set" ? [op.id] : op.do === "move" || op.do === "remove" ? op.ids : []);

/** What changed between two boards, chart by chart. */
export type Changed = { id: string; was: Tile | null; now: Tile | null };
export function changesOf(was: Board, now: Board): Changed[] {
  const ids = [...new Set([...order(now.sheet), ...order(was.sheet)])];
  return ids.flatMap((id) => { const [before, after] = [was.tiles[id] ?? null, now.tiles[id] ?? null]; return JSON.stringify(before) === JSON.stringify(after) ? [] : [{ id, was: before, now: after }]; });
}
