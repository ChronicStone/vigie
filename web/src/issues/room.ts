/** In the order they are read. */
export const EVERY = ["title", "where", "trend", "priority", "n", "customers", "who"] as const;
export type Column = (typeof EVERY)[number];

/** What a list holds: how wide each title and each place is in its cell, in px, and how many signs its longest figures have. */
type Held = { titles: readonly number[]; places: readonly number[]; errors: number; customers: number };
/** A name of 20 letters, and what a title keeps when Where stands beside it. */
const [LEAST, BESIDE] = [210, 270];
/** Where: the end of a route, and a long route whole. */
const [SHORT, LONG] = [100, 210];
/** The last column is as far from the edge as the first. */
const EDGE = 8;
const figure = (head: number, signs: number) => Math.max(head, 24 + Math.ceil(signs * 8.4));

/** What leaves when a title has no room, in the order it is tried. The trend is what the list is read by: it stays the longest. */
const LEAVE: readonly (readonly Column[])[] = [[], ["where"], ["where", "priority"], ["where", "priority", "customers"], ["where", "priority", "customers", "who"], ["where", "priority", "customers", "who", "trend"]];

const cut = (widths: readonly number[], room: number) => widths.reduce((sum, one) => sum + Number(one > room), 0);
/** Where the line between the titles and the places goes, so that the fewest of them are cut. */
function shared(room: number, { titles, places }: Held) {
  let [best, fewest] = [0, Infinity];
  for (let where = Math.min(LONG, Math.max(SHORT, ...places), room - BESIDE); where >= SHORT; where--) {
    const all = cut(places, where) + cut(titles, room - where);
    if (all < fewest) [best, fewest] = [where, all];
  }
  return best;
}

/** The columns that stay and what they take at least, in px. */
export function columnsIn(have: readonly Column[], wide: number, held: Held): Partial<Record<Column, number>> {
  for (const gone of LEAVE) {
    const left = have.filter((one) => !gone.includes(one));
    const edge = (one: Column) => (left.at(-1) === one ? EDGE : 0);
    const own = { trend: 58, priority: 28, n: figure(62, held.errors) + edge("n"), customers: figure(88, held.customers) + edge("customers"), who: 44 };
    const room = left.reduce((sum, one) => (one === "title" || one === "where" ? sum : sum - own[one]), wide);
    const where = left.includes("where") ? shared(room, held) : 0;
    if ((left.includes("where") ? where > 0 : room >= LEAST) || gone === LEAVE.at(-1)) {
      const title = Math.min(room - where, Math.max(LEAST, ...held.titles));
      return Object.fromEntries(left.map((one) => [one, one === "title" ? title : one === "where" ? where : own[one]]));
    }
  }
  return {};
}

/** Two bars in one, for a narrow column. */
export const squeezed = (bars: readonly number[]) => Array.from({ length: Math.ceil(bars.length / 2) }, (_, i) => bars[2 * i]! + (bars[2 * i + 1] ?? 0));

let canvas: CanvasRenderingContext2D | null | undefined;
/** How wide each of these is in a row of the list. */
export function widthsIn(place: Element, words: readonly string[]) {
  canvas ??= document.createElement("canvas").getContext("2d");
  if (!canvas) return [];
  const { fontStyle, fontWeight, fontSize, fontFamily } = getComputedStyle(place);
  canvas.font = `${fontStyle} ${fontWeight} ${fontSize} ${fontFamily}`;
  return words.map((one) => Math.ceil(canvas!.measureText(one).width));
}
/** A letter of a route, set as code. */
export const LETTER = 7.7;
