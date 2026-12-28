/**
 * The sheet of a dashboard: always full, whatever is done to it.
 * A band is as wide as the board and as high as someone made it. Inside, a node is one chart, or a row or a column of
 * nodes that fills its place. A hole or an overlap has no way to be written down, and every line of the sheet is the air
 * between two nodes. Nothing here asks for anything: the page, the server and the agents share this file.
 */
export type Node = string | { dir: "row" | "col"; kids: { /** Its share of the whole. */ size: number; node: Node }[] };
export type Band = { id: string; h: number; /** null only while the hand holds what was in it. */ node: Node | null };
export type Sheet = Band[];
type Split = Exclude<Node, string>;

export type Rect = { x: number; y: number; w: number; h: number };
/** The line between two parts of a band, or under it. `path` leads to the row or column, `at` is the part before it. */
export type LineAt = { band: string } & ({ path: number[]; at: number } | { bottom: true });
export type Line = Rect & { id: string; dir: "v" | "h"; at: LineAt };
export type Cross = { id: string; x: number; y: number; v: Line[]; h: Line[] };
export type Placed = { rects: Map<string, Rect>; holes: Rect[]; lines: Line[]; crosses: Cross[]; bands: (Rect & { id: string })[]; height: number };

export type Side = "left" | "right" | "top" | "bottom";
/** Where a chart goes, said by what is there and never by a number: it still means the same after someone else changed the board. */
export type Target =
  /** A band of its own. */
  | { under: /** null: over all of them. */ string | null }
  /** Next to the part that holds these charts. */
  | { beside: string[]; side: Side }
  /** The two change places. */
  | { swap: string };

export const [LEAST_W, LEAST_H, MOST_H] = [112, 84, 1200];
export const HIGH = { number: 132, chart: 272, /** On a phone, with the names of its lines. */ named: 352, /** Two, one over the other. */ two: 400 } as const;

/** The air between two charts: `--k-between`, which is less on a phone. */
export const [GAP, PHONE] = [12, 600];
export const gapIn = (W: number) => (W <= PHONE ? 8 : GAP);

export const row = (...kids: [number, Node][]): Node => ({ dir: "row", kids: kids.map(([size, node]) => ({ size, node })) });
export const col = (...kids: [number, Node][]): Node => ({ dir: "col", kids: kids.map(([size, node]) => ({ size, node })) });
/** Side by side, each as wide as the others. */
export const equally = (ids: readonly string[]): Node => (ids.length === 1 ? ids[0]! : row(...ids.map((id): [number, Node] => [1 / ids.length, id])));

export const leaves = (node: Node | null): string[] => (node === null ? [] : typeof node === "string" ? [node] : node.kids.flatMap((kid) => leaves(kid.node)));
/** Every chart, as one reads: left to right, then down. */
export const order = (sheet: Sheet) => sheet.flatMap(({ node }) => leaves(node));

const least = (node: Node, side: "w" | "h"): number => {
  if (typeof node === "string") return side === "w" ? LEAST_W : LEAST_H;
  const each = node.kids.map((kid) => least(kid.node, side));
  return (node.dir === "row") === (side === "w") ? each.reduce((sum, one) => sum + one, 0) + (each.length - 1) * GAP : Math.max(...each);
};

/** One in another of the same direction is one, alone is itself, and the shares add up to one. */
export function tidy(node: Node | null): Node | null {
  if (node === null || typeof node === "string") return node;
  const kids = node.kids.flatMap((kid) => {
    const inner = tidy(kid.node);
    if (inner === null) return [];
    if (typeof inner !== "string" && inner.dir === node.dir) return inner.kids.map((each) => ({ size: each.size * kid.size, node: each.node }));
    return [{ size: kid.size, node: inner }];
  });
  if (kids.length < 2) return kids[0]?.node ?? null;
  const whole = kids.reduce((sum, { size }) => sum + size, 0);
  return { dir: node.dir, kids: kids.map((kid) => ({ ...kid, size: kid.size / whole })) };
}
const settled = (sheet: Sheet, hold = false): Sheet =>
  sheet.flatMap((band): Band[] => {
    const node = tidy(band.node);
    if (node === null) return hold ? [{ ...band, node }] : [];
    return [{ ...band, node, h: Math.max(band.h, least(node, "h")) }];
  });

// ── Where everything is ──────────────────────────────────────────────────────────────────────────────────────────────

/** Whole pixels, with the air between two neighbours. */
function lengths(kids: Split["kids"], length: number, gap: number): { from: number; long: number }[] {
  const room = length - (kids.length - 1) * gap;
  const whole = kids.reduce((all, { size }) => all + size, 0);
  let sum = 0;
  return kids.map(({ size }, i) => {
    const from = Math.round((sum / whole) * room) + i * gap;
    sum += size;
    return { from, long: Math.round((sum / whole) * room) + i * gap - from };
  });
}
const partOf = (box: Rect, dir: Split["dir"], { from, long }: { from: number; long: number }): Rect => (dir === "row" ? { ...box, x: box.x + from, w: long } : { ...box, y: box.y + from, h: long });

export function draw(sheet: Sheet, W: number): Placed {
  const gap = gapIn(W);
  const placed: Omit<Placed, "crosses" | "height"> = { rects: new Map(), holes: [], lines: [], bands: [] };
  const visit = (node: Node, box: Rect, band: string, path: number[]) => {
    if (typeof node === "string") return void placed.rects.set(node, box);
    const parts = lengths(node.kids, node.dir === "row" ? box.w : box.h, gap);
    for (const [i, part] of parts.entries()) {
      const own = partOf(box, node.dir, part);
      visit(node.kids[i]!.node, own, band, [...path, i]);
      if (i === parts.length - 1) continue;
      const line = node.dir === "row" ? { ...own, x: own.x + own.w, w: gap, dir: "v" as const } : { ...own, y: own.y + own.h, h: gap, dir: "h" as const };
      placed.lines.push({ ...line, id: `${band}.${path.join("-")}.${i}`, at: { band, path, at: i } });
    }
  };
  let y = 0;
  for (const { id, h, node } of sheet) {
    const box = { x: 0, y, w: W, h };
    placed.bands.push({ ...box, id });
    if (node) visit(node, box, id, []);
    else placed.holes.push(box);
    y += h;
    placed.lines.push({ x: 0, y, w: W, h: gap, dir: "h", id: `${id}.bottom`, at: { band: id, bottom: true } });
    y += gap;
  }
  return { ...placed, crosses: crossesOf(placed.lines, W), height: y };
}

/** Where lines meet. A cross takes hold of all of them. */
function crossesOf(lines: readonly Line[], W: number): Cross[] {
  const all = new Map<string, Cross>();
  const level = lines.filter(({ dir }) => dir === "h");
  for (const v of lines) {
    if (v.dir !== "v" || v.x <= 0 || v.x >= W) continue;
    for (const h of level) {
      if (h.y < v.y - h.h || h.y > v.y + v.h || v.x < h.x - v.w || v.x > h.x + h.w) continue;
      const id = `${v.x}.${h.y}`;
      const cross = all.get(id) ?? { id, x: v.x, y: h.y, v: [], h: [] };
      if (!cross.v.includes(v)) cross.v.push(v);
      if (!cross.h.includes(h)) cross.h.push(h);
      all.set(id, cross);
    }
  }
  return [...all.values()];
}

// ── Moving a line ────────────────────────────────────────────────────────────────────────────────────────────────────

const within = (node: Node, path: readonly number[]): Node => path.reduce<Node>((here, i) => (here as Split).kids[i]!.node, node);
const put = (node: Node, [first, ...rest]: readonly number[], next: Node): Node => (first === undefined || typeof node === "string" ? next : { ...node, kids: node.kids.map((kid, i) => (i === first ? { ...kid, node: put(kid.node, rest, next) } : kid)) });
const onBand = (sheet: Sheet, id: string, change: (band: Band) => Band): Sheet => sheet.map((band) => (band.id === id ? change(band) : band));

function boxAt({ node, h }: Band, W: number, path: readonly number[]): Rect {
  let [here, box] = [node!, { x: 0, y: 0, w: W, h }];
  for (const i of path) {
    const { dir, kids } = here as Split;
    box = partOf(box, dir, lengths(kids, dir === "row" ? box.w : box.h, gapIn(W))[i]!);
    here = kids[i]!.node;
  }
  return box;
}

/** Moves one line by so many pixels. What is squeezed to its least pushes the next one. */
export function pull(sheet: Sheet, W: number, where: LineAt, by: number): Sheet {
  if ("bottom" in where) return onBand(sheet, where.band, (band) => ({ ...band, h: Math.max(band.node ? least(band.node, "h") : LEAST_H, Math.min(MOST_H, Math.round(band.h + by))) }));
  return onBand(sheet, where.band, (band) => {
    const split = within(band.node!, where.path) as Split;
    const side = split.dir === "row" ? "w" : "h";
    const long = lengths(split.kids, boxAt(band, W, where.path)[side], gapIn(W)).map((one) => one.long);
    const each = split.kids.map((kid) => least(kid.node, side));
    const before = long.map((_, i) => i).slice(0, where.at + 1).toReversed();
    const after = long.map((_, i) => i).slice(where.at + 1);
    const [squeezed, grows] = by < 0 ? [before, where.at + 1] : [after, where.at];
    const spare = (i: number) => Math.max(0, long[i]! - each[i]!);
    let left = Math.min(Math.abs(Math.round(by)), squeezed.reduce((sum, i) => sum + spare(i), 0));
    const given = left;
    for (const i of squeezed) {
      const take = Math.min(left, spare(i));
      long[i]! -= take;
      left -= take;
    }
    long[grows]! += given;
    return { ...band, node: tidy(put(band.node!, where.path, { ...split, kids: split.kids.map((kid, i) => ({ ...kid, size: long[i]! })) })) };
  });
}
/** The same share for each part of a row or a column. */
export const even = (sheet: Sheet, where: LineAt): Sheet =>
  "bottom" in where ? sheet : onBand(sheet, where.band, (band) => {
    const split = within(band.node!, where.path) as Split;
    return { ...band, node: put(band.node!, where.path, { ...split, kids: split.kids.map((kid) => ({ ...kid, size: 1 / split.kids.length })) }) };
  });
/** The bands of `next` that are not as they were. */
export const changedIn = (was: Sheet, next: Sheet): Sheet => next.filter((band) => !was.includes(band));
/** The sizes of some bands, for those that still hold the same charts in the same order. Of the others, only the height. */
export const sized = (sheet: Sheet, sizes: Sheet): Sheet => {
  const all = new Map(sizes.map((band) => [band.id, band]));
  return settled(sheet.map((band) => {
    const to = all.get(band.id);
    return !to ? band : shapeOf(to.node) === shapeOf(band.node) ? to : { ...band, h: to.h };
  }));
};

// ── Putting a chart somewhere ────────────────────────────────────────────────────────────────────────────────────────

const share = ({ kids }: Split) => kids.reduce((sum, { size }) => sum + size, 0) / kids.length;
const swapped = (node: Node | null, a: string, b: string): Node | null => (node === null ? null : typeof node === "string" ? (node === a ? b : node === b ? a : node) : { ...node, kids: node.kids.map((kid) => ({ ...kid, node: swapped(kid.node, a, b)! })) });
const without = (node: Node | null, ids: ReadonlySet<string>): Node | null => (node === null ? null : typeof node === "string" ? (ids.has(node) ? null : node) : { ...node, kids: node.kids.flatMap((kid) => { const next = without(kid.node, ids); return next === null ? [] : [{ ...kid, node: next }]; }) });
const renamed = (node: Node, as: (id: string) => string): Node => (typeof node === "string" ? as(node) : { ...node, kids: node.kids.map((kid) => ({ ...kid, node: renamed(kid.node, as) })) });

/** The way to the smallest part that holds all of these charts. */
function wayTo(node: Node, ids: ReadonlySet<string>, path: number[] = []): number[] {
  if (typeof node === "string") return path;
  const inside = node.kids.findIndex((kid) => { const held = new Set(leaves(kid.node)); return [...ids].every((id) => held.has(id)); });
  return inside < 0 ? path : wayTo(node.kids[inside]!.node, ids, [...path, inside]);
}
function beside(whole: Node, ids: ReadonlySet<string>, side: Side, next: Node, size: number | null): Node {
  const dir = side === "left" || side === "right" ? "row" : "col";
  const after = side === "right" || side === "bottom";
  const path = wayTo(whole, ids);
  const at = path.at(-1);
  const over = path.slice(0, -1);
  const parent = at === undefined ? null : (within(whole, over) as Split);
  if (parent?.dir === dir) return put(whole, over, { ...parent, kids: parent.kids.toSpliced(after ? at! + 1 : at!, 0, { size: size ?? share(parent), node: next }) });
  const own = within(whole, path);
  // At the end of a row, not beside it: each one there gives a little.
  if (typeof own !== "string" && own.dir === dir) { const kid = { size: size ?? share(own), node: next }; return put(whole, path, { ...own, kids: after ? [...own.kids, kid] : [kid, ...own.kids] }); }
  return put(whole, path, { dir, kids: after ? [{ size: 0.5, node: own }, { size: 0.5, node: next }] : [{ size: 0.5, node: next }, { size: 0.5, node: own }] });
}

/** Its share of the row or column it is in, when it only moves along it: it keeps its size. */
function shareOf({ node }: Band, id: string, near: ReadonlySet<string>): number | null {
  const look = (here: Node | null): number | null => {
    if (here === null || typeof here === "string") return null;
    const own = here.kids.find((kid) => kid.node === id);
    if (own) return here.kids.some((kid) => typeof kid.node === "string" && kid.node !== id && near.has(kid.node)) ? own.size : null;
    for (const kid of here.kids) { const found = look(kid.node); if (found !== null) return found; }
    return null;
  };
  return look(node);
}

export const remove = (sheet: Sheet, ids: readonly string[]): Sheet => { const gone = new Set(ids); return settled(sheet.map((band) => ({ ...band, node: without(band.node, gone) }))); };

const NEW = "\0";
/**
 * Puts charts at a place, taking them from where they were. null: what the place was said by is not there any more.
 * The new ones go in first, then the old ones leave: the places are those of the sheet as it is on screen.
 * `hold`: a band left empty stays open until the hand lets go, so nothing under the pointer moves.
 */
export function place(sheet: Sheet, ids: readonly string[], target: Target, { band: own, h = HIGH.chart, hold = false }: { /** The id of the band it may need. */ band: string; h?: number; hold?: boolean }): Sheet | null {
  const there = new Set(order(sheet));
  if ("swap" in target) {
    if (!there.has(target.swap)) return null;
    if (ids.length === 1 && there.has(ids[0]!)) return sheet.map((band) => ({ ...band, node: swapped(band.node, ids[0]!, target.swap) }));
    return place(sheet, ids, { beside: [target.swap], side: "right" }, { band: own, h, hold });
  }
  const next = renamed(equally(ids), (id) => NEW + id);
  const put_ = (): Sheet | null => {
    if ("under" in target) {
      const at = target.under === null ? 0 : sheet.findIndex(({ id }) => id === target.under) + 1;
      return target.under !== null && at === 0 ? null : sheet.toSpliced(at, 0, { id: own, h, node: next });
    }
    const near = new Set(target.beside.filter((id) => there.has(id)));
    const band = near.size ? sheet.find(({ node }) => { const held = new Set(leaves(node)); return [...near].every((id) => held.has(id)); }) ?? sheet.find(({ node }) => leaves(node).some((id) => near.has(id))) : undefined;
    if (!band) return null;
    const here = new Set(leaves(band.node).filter((id) => near.has(id)));
    const size = ids.length === 1 ? shareOf(band, ids[0]!, new Set(leaves(band.node))) : null;
    const stacked = target.side === "top" || target.side === "bottom";
    return onBand(sheet, band.id, (one) => ({ ...one, node: beside(one.node!, here, target.side, next, sameDir(one, ids[0]!, here, target.side) ? size : null), h: stacked ? Math.max(one.h, HIGH.two) : one.h }));
  };
  const with_ = put_();
  if (!with_) return null;
  const moved = new Set(ids);
  return settled(with_.map((band) => { const node = without(band.node, moved); return { ...band, node: node && renamed(node, (id) => (id.startsWith(NEW) ? id.slice(1) : id)) }; }), hold);
}
/** It moves inside the row or column it is already in. */
function sameDir({ node }: Band, id: string, near: ReadonlySet<string>, side: Side): boolean {
  if (!node) return false;
  const parent = (ids: ReadonlySet<string>) => { const path = wayTo(node, ids); return JSON.stringify(path.slice(0, -1)); };
  if (!leaves(node).includes(id)) return false;
  const [mine, theirs] = [parent(new Set([id])), parent(near)];
  const split = within(node, JSON.parse(mine) as number[]);
  return mine === theirs && typeof split !== "string" && split.dir === (side === "left" || side === "right" ? "row" : "col");
}
/** The hand let go: the bands it left empty close. */
export const letGo = (sheet: Sheet) => settled(sheet);

// ── What the hand is over ────────────────────────────────────────────────────────────────────────────────────────────

const [NEAR, EDGE] = [13, 18];
const inside = ({ x, y, w, h }: Rect, at: { x: number; y: number }) => at.x >= x && at.x < x + w && at.y >= y && at.y < y + h;

/** On a line: between its two sides. At the end of a band: last in it. On a side of a chart: beside it. In the middle: they change places. */
export function aim({ rects, lines, bands }: Placed, sheet: Sheet, W: number, at: { x: number; y: number }, lifted: readonly string[]): Target | null {
  const { x, y } = at;
  if (lifted.some((id) => { const box = rects.get(id); return box && inside(box, at); })) return null;
  if (y <= NEAR) return { under: null };
  const far = (line: Line) => Math.abs(line.dir === "v" ? x - line.x - line.w / 2 : y - line.y - line.h / 2);
  const line = lines.filter((one) => far(one) <= NEAR && (one.dir === "v" ? y >= one.y && y < one.y + one.h : x >= one.x && x < one.x + one.w)).toSorted((a, b) => far(a) - far(b))[0];
  if (line) {
    if ("bottom" in line.at) return { under: line.at.band };
    const split = within(sheet.find(({ id }) => id === line.at.band)!.node!, line.at.path) as Split;
    return { beside: leaves(split.kids[line.at.at]!.node), side: split.dir === "row" ? "right" : "bottom" };
  }
  const band = bands.find((one) => inside(one, at));
  if (!band) return { under: sheet.at(-1)?.id ?? null };
  const all = leaves(sheet.find(({ id }) => id === band.id)!.node);
  const found = [...rects].find(([, box]) => inside(box, at));
  if (!found || !all.length) return { under: sheet[sheet.findIndex(({ id }) => id === band.id) - 1]?.id ?? null };
  if (x < EDGE) return { beside: all, side: "left" };
  if (x > W - EDGE) return { beside: all, side: "right" };
  const [of, box] = found;
  const [across, down] = [(x - box.x) / box.w, (y - box.y) / box.h];
  if (lifted.length === 1 && rects.has(lifted[0]!) && Math.abs(across - 0.5) < 0.17 && Math.abs(down - 0.5) < 0.2) return { swap: of };
  const sides: [number, Side][] = [[across, "left"], [1 - across, "right"], [down, "top"], [1 - down, "bottom"]];
  // Too narrow for two: one goes over the other.
  const room = sides.filter(([, side]) => side === "top" || side === "bottom" || box.w >= 2 * LEAST_W + GAP);
  return { beside: [of], side: room.toSorted((a, b) => a[0] - b[0])[0]![1] };
}

const shapeOf = (node: Node | null): string => (node === null ? "" : typeof node === "string" ? JSON.stringify(node) : `${node.dir}(${node.kids.map((kid) => shapeOf(kid.node)).join()})`);
/** The same charts in the same places, whatever their sizes: nothing to show, nothing to undo. */
export const same = (a: Sheet, b: Sheet) => a.map(({ node }) => shapeOf(node)).join("|") === b.map(({ node }) => shapeOf(node)).join("|");

/** The chart on that side of this one. */
export function neighbour({ rects }: Placed, id: string, side: Side): string | null {
  const box = rects.get(id);
  if (!box) return null;
  const level = side === "left" || side === "right";
  const isThere = (one: Rect) => (side === "left" ? one.x + one.w <= box.x : side === "right" ? one.x >= box.x + box.w : side === "top" ? one.y + one.h <= box.y : one.y >= box.y + box.h);
  // First those that face it, then the others.
  const far = (one: Rect) => {
    const [across, down] = [Math.abs(one.x + one.w / 2 - box.x - box.w / 2), Math.abs(one.y + one.h / 2 - box.y - box.h / 2)];
    const facing = level ? one.y < box.y + box.h && box.y < one.y + one.h : one.x < box.x + box.w && box.x < one.x + one.w;
    return (facing ? 0 : 100_000) + (level ? across + 0.2 * down : down + 0.2 * across);
  };
  return [...rects].filter(([other, one]) => other !== id && isThere(one)).toSorted(([, a], [, b]) => far(a) - far(b))[0]?.[0] ?? null;
}

// ── In less room ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** The same charts for someone who reads in less room than its author had: a band whose charts would be too narrow is cut into rows. */
export function fitTo(sheet: Sheet, W: number, isFigure: (id: string) => boolean): Sheet {
  const [CHART, FIGURE] = [300, 150];
  return sheet.flatMap((band) => {
    const ids = leaves(band.node);
    const { rects } = draw([band], W);
    if (ids.every((id) => rects.get(id)!.w >= (isFigure(id) ? FIGURE : CHART) || rects.get(id)!.w >= W)) return [band];
    const rows: string[][] = [];
    for (const id of ids) {
      const last = rows.at(-1);
      const most = Math.max(1, Math.floor(W / (isFigure(id) ? FIGURE : CHART)));
      if (last && last.length < Math.min(most, isFigure(id) ? 4 : 2) && isFigure(last[0]!) === isFigure(id)) last.push(id);
      else rows.push([id]);
    }
    // One alone at the end of figures takes the row; of three charts, the last one does.
    return rows.map((each, i) => ({ id: `${band.id}~${i}`, h: isFigure(each[0]!) ? HIGH.number : Math.max(HIGH.chart, rects.get(each[0]!)!.h), node: equally(each) }));
  });
}

/** The order somebody chose for a phone, with the charts added since at the end, and without those that are gone. */
export function phoneOrder(sheet: Sheet, phone: readonly string[] | undefined): string[] {
  const all = order(sheet);
  if (!phone) return all;
  const chosen = phone.filter((id) => all.includes(id));
  return [...chosen, ...all.filter((id) => !chosen.includes(id))];
}
/** One under the other, for a phone. Two figures that follow each other share a row, unless the name of one needs all of it. A chart of several lines has room for their names over it. */
export function stacked(sheet: Sheet, phone: readonly string[] | undefined, isFigure: (id: string) => boolean, isLong: (id: string) => boolean = () => false, isSplit: (id: string) => boolean = () => false): Sheet {
  const rows: string[][] = [];
  for (const id of phoneOrder(sheet, phone)) {
    const last = rows.at(-1);
    if (last?.length === 1 && [id, last[0]!].every((one) => isFigure(one) && !isLong(one))) last.push(id);
    else rows.push([id]);
  }
  return rows.map((each) => ({ id: `phone-${each[0]!}`, h: isFigure(each[0]!) ? HIGH.number : isSplit(each[0]!) ? HIGH.named : HIGH.chart, node: equally(each) }));
}
