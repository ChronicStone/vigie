import type { BlockJson, PanelJson } from "../../../sdk/json/index.ts";

/** Where a block is written, from the top of the definitions. The server finds its question again by it. */
export type At = readonly (string | number)[];
export type Layout = { at: At; blocks: readonly BlockJson[] };
/** One of the page's own blocks, by its name, or one from the definitions. */
export type Placed = { built: string } | { at: At; block: BlockJson };

const isBuilt = (item: Placed): item is { built: string } => "built" in item && !("at" in item);
const builtIn = (blocks: readonly BlockJson[]): string[] => blocks.flatMap((block) => ("built" in block ? [block.built] : "row" in block ? builtIn(block.row) : "group" in block ? builtIn(block.items) : []));

/**
 * What a page shows, in order. `names` are the blocks it draws by itself, in its own order. The rest of a list is all it
 * did not name, so a block that a later Vigie adds has its place. That rest starts from the next layout: for one job,
 * from what the project decided for every run.
 */
export function orderOf(names: readonly string[], ...layouts: readonly (Layout | undefined)[]): Placed[] {
  const [layout, ...others] = layouts.filter((one) => one !== undefined);
  if (!layout) return names.map((built) => ({ built }));
  const named = new Set(builtIn(layout.blocks));
  const place = (block: BlockJson, at: At): Placed[] => {
    if ("built" in block) return names.includes(block.built) ? [{ built: block.built }] : [];
    if ("rest" in block) return orderOf(names, ...others).filter((item) => !isBuilt(item) || (!named.has(item.built) && !block.rest.includes(item.built)));
    // One of the page's own blocks keeps its own width: beside another, it comes after it.
    if ("row" in block && builtIn(block.row).length) return block.row.flatMap((inner, i) => place(inner, [...at, "row", i]));
    return [{ at, block }];
  };
  return layout.blocks.flatMap((block, i) => place(block, [...layout.at, i]));
}

/** Of the blocks a page only draws where the project places them, the ones it does place. */
export const placedIn = (names: readonly string[], layouts: readonly (Layout | undefined)[]) => names.filter((name) => layouts.some((layout) => layout && builtIn(layout.blocks).includes(name)));

/** What is drawn as one: facts, names, links and buttons that follow each other, numbers side by side, or one question. */
export type Piece =
  | { is: "built"; name: string }
  | { is: "card"; title?: string; items: { at: At; block: BlockJson }[] }
  | { is: "figures"; title?: string; items: { at: At; block: PanelJson }[] }
  | { is: "panel"; at: At; block: BlockJson; title?: string; span: number };

const isLight = (block: BlockJson) => "facts" in block || "link" in block || "action" in block || ("entity" in block && block.id !== undefined);
const isNumber = (block: BlockJson): block is PanelJson => "ask" in block && (block.as === "number" || (!block.as && "measure" in block.ask && !block.ask.by?.length && !block.ask.over));

export function piecesOf(order: readonly Placed[]): Piece[] {
  const pieces: Piece[] = [];
  const add = (at: At, block: BlockJson, span: number, title?: string) => {
    if ("row" in block) return block.row.forEach((inner, i) => add([...at, "row", i], inner, Math.max(3, Math.floor(12 / block.row.length)), title));
    if ("group" in block) return block.items.forEach((inner, i) => add([...at, "items", i], inner, 12, block.group));
    const last = pieces.at(-1);
    if (isLight(block)) return void (last?.is === "card" && last.title === title ? last.items.push({ at, block }) : pieces.push({ is: "card", title, items: [{ at, block }] }));
    if (isNumber(block)) return void (last?.is === "figures" && last.title === title ? last.items.push({ at, block }) : pieces.push({ is: "figures", title, items: [{ at, block }] }));
    pieces.push({ is: "panel", at, block, title, span });
  };
  for (const item of order) if (isBuilt(item)) pieces.push({ is: "built", name: item.built }); else add(item.at, item.block, 12);
  return pieces;
}

export { measureName, spoken } from "@web/lib/spoken.ts";
/** "Order 7788" under Order is 7788. */
export const shortOf = (name: string, one: string) => (name.startsWith(`${one} `) && name.length > one.length + 1 ? name.slice(one.length + 1) : name);
/** Whose it is, by the name the project gives it: read before the rest, in a list and on its page. */
export const isWho = (label: string) => /^(?:customer|client|account|buyer)$/i.test(label);
