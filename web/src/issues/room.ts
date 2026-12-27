/** In the order they are read. */
export const EVERY = ["title", "trend", "priority", "n", "customers", "last", "who"] as const;
export type Column = (typeof EVERY)[number];

/** How many signs the longest figures of a list have. */
type Held = { errors: number; customers: number };
/** What broke, and under it where: a name of 20 letters. */
const LEAST = 210;
/** The last column is as far from the edge as the first. */
const EDGE = 8;
const figure = (head: number, signs: number) => Math.max(head, 24 + Math.ceil(signs * 8.4));

/** What leaves when a title has no room, in the order it is tried. When it was seen last says whether it is still there: it stays, and says how many when their column is gone. */
const LEAVE: readonly (readonly Column[])[] = [[], ["priority"], ["priority", "customers"], ["priority", "customers", "who"], ["priority", "customers", "who", "trend"], ["priority", "customers", "who", "trend", "n"]];
/** A title that is cut for a column that says less than itself. */
const ROOMY = 300;

/** The columns that stay and what they take at least, in px. */
export function columnsIn(have: readonly Column[], wide: number, held: Held): Partial<Record<Column, number>> {
  for (const gone of LEAVE) {
    const left = have.filter((one) => !gone.includes(one));
    const edge = (one: Column) => (left.at(-1) === one ? EDGE : 0);
    const own = { trend: 58, priority: 28, n: figure(62, held.errors), customers: figure(88, held.customers), last: 112 + edge("last"), who: 44 };
    const room = left.reduce((sum, one) => (one === "title" ? sum : sum - own[one]), wide);
    if (room >= ROOMY || gone === LEAVE.at(-1)) return Object.fromEntries(left.map((one) => [one, one === "title" ? Math.min(Math.max(LEAST, room), ROOMY) : own[one]]));
  }
  return {};
}

/** Two bars in one, for a narrow column. */
export const squeezed = (bars: readonly number[]) => Array.from({ length: Math.ceil(bars.length / 2) }, (_, i) => bars[2 * i]! + (bars[2 * i + 1] ?? 0));
