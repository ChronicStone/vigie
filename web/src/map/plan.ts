import type { Block, City, Column, Street, Tie } from "./city.ts";

/**
 * Where everything stands, worked out from what there is and from nothing else: the same city always has the same plan.
 * One street under the other, read from left to right, and what many use along all of them. A wire runs in the room between
 * two blocks or between two streets, never over a block.
 */
export interface Box { x: number; y: number; w: number; h: number }
export interface Wire { id: string; from: string; to: string; tone: Tie["tone"]; rate: number; points: readonly (readonly [x: number, y: number])[] }
export interface Placed { column: Column; box: Box; parts: ReadonlyMap<string, Box> }
export interface Plan { boxes: ReadonlyMap<string, Box>; called: Placed[]; shared: Placed[]; wires: Wire[]; width: number; height: number }

/** The parts of a block, in px. map.module.css draws them of these heights. */
export const HEAD = 42;
const [COURSE, FACTS, LINE] = [52, 54, 32];
export const tallOf = ({ course, facts, slots, rows, more }: Block) => HEAD + (course ? COURSE : 0) + (facts.length || slots ? FACTS : 0) + (rows.length + (more ? 1 : 0)) * LINE;
const lineOf = (block: Block, id: string) => { const at = block.rows.findIndex((row) => row.id === id); return at < 0 ? HEAD / 2 : HEAD - 1 + (block.course ? COURSE : 0) + (block.facts.length || block.slots ? FACTS : 0) + at * LINE + LINE / 2; };

/** The middle of its figures: what goes wrong without a line of its own comes out there. */
const factsOf = (block: Block) => (block.facts.length ? HEAD - 1 + (block.course ? COURSE : 0) + FACTS / 2 : PORT);

const EDGE = 48;
const [CALLER, SERVICE, WORKER, LEAN] = [168, 330, 182, 240];
/** Between two blocks, and between two streets. A small system stands closer. */
const [ACROSS, DOWN, CLOSE] = [72, 64, 64];
/** Between two that stand one under the other. */
const [UNDER, APART] = [10, 24];
/** Two roads side by side, and how far before the column the first three run: the middle of the room first. */
const TRACK = 16;
const ROADS = [31, 47, 15];
/** Along the streets: a column of who calls, of a store with its tables, of anything else. */
const ALONG = { caller: 156, store: 216, other: 156 };
const BESIDE = 3;
const PORT = HEAD / 2;

type Point = readonly [number, number];
const right = (box: Box) => box.x + box.w;
const foot = (box: Box) => box.y + box.h;
/** Without the corners that turn nothing. */
const straight = (points: readonly Point[]) => points.filter((point, i) => {
  const [before, after] = [points[i - 1], points[i + 1]];
  if (before && before[0] === point[0] && before[1] === point[1]) return false;
  return !before || !after || !((before[0] === point[0] && point[0] === after[0]) || (before[1] === point[1] && point[1] === after[1]));
});

export function planOf(city: City): Plan {
  const boxes = new Map<string, Box>();
  const put = (block: Block, x: number, y: number, w: number) => { const box = { x, y, w, h: tallOf(block) }; boxes.set(block.id, box); return box; };
  /** One under the other, and where they end. */
  const pile = (blocks: readonly Block[], x: number, y: number, w: number, gap: number) => blocks.reduce((at, block) => foot(put(block, x, at, w)) + gap, y) - (blocks.length ? gap : 0);
  const wires: Wire[] = [];
  const wire = ({ from, to, tone, rate, row }: Tie, points: readonly Point[]) => void wires.push({ id: `${from}>${to}${row ? ` ${row}` : ""}${tone === "blue" ? "" : ` ${tone}`}`, from, to, tone, rate, points: straight(points) });
  const plan = city.shared.length || city.called.length || city.streets.filter(({ service }) => service).length > 2 ? along : compact;
  return plan(city, { boxes, put, pile, wires, wire });
}
type Pen = { boxes: Map<string, Box>; put: (block: Block, x: number, y: number, w: number) => Box; pile: (blocks: readonly Block[], x: number, y: number, w: number, gap: number) => number; wires: Wire[]; wire: (tie: Tie, points: readonly Point[]) => void };

/** Roads that go up and down in the same room before a column. Those of one key are one road, and two that would lie over each other each have their track. */
function tracksOf(roads: readonly { key: string; edge: number; from: number; to: number }[]) {
  const taken: { edge: number; from: number; to: number; track: number }[] = [];
  return new Map([...Map.groupBy(roads, ({ key, edge }) => `${edge} ${key}`)].map(([key, those]) => {
    const [edge, from, to] = [those[0]!.edge, Math.min(...those.flatMap((one) => [one.from, one.to])), Math.max(...those.flatMap((one) => [one.from, one.to]))];
    const track = ROADS.find((free) => taken.every((one) => one.edge !== edge || one.track !== free || one.to < from || one.from > to)) ?? ROADS.at(-1)!;
    taken.push({ edge, from, to, track });
    return [key, edge - track];
  }));
}

/* ---- One or two services: they stand over their queues, with those that work on them beside. ---- */

function compact(city: City, { boxes, pile, wires, wire }: Pen): Plan {
  const [services, jobs] = [city.streets.filter(({ service }) => service), city.streets.filter(({ service }) => !service)];
  const goes = (from: string) => city.ties.filter((tie) => tie.from === from);
  const queues = new Set(jobs.flatMap(({ queues: own }) => own?.id ?? []));
  const [first, clocks] = [city.callers.filter(({ id }) => !goes(id).length || goes(id).some(({ to }) => !queues.has(to))), city.callers.filter(({ id }) => goes(id).length > 0 && goes(id).every(({ to }) => queues.has(to)))];
  const xs = EDGE + (city.callers.length ? CALLER + CLOSE : 0);
  const xw = xs + SERVICE + CLOSE;
  const hands = jobs.some(({ workers }) => workers.length);
  const xl = xw + (hands ? WORKER + CLOSE : 0);
  const callersEnd = pile(first, EDGE, EDGE, CALLER, UNDER);
  const servicesEnd = pile(services.map(({ service }) => service!), xs, EDGE, SERVICE, APART);
  const leansEnd = pile(services.flatMap(({ leans }) => leans), xl, EDGE, LEAN, UNDER);
  let y = Math.max(EDGE, callersEnd + APART, servicesEnd + (services.length ? DOWN : 0), leansEnd + (leansEnd > EDGE ? 20 : 0));
  let end = Math.max(callersEnd, servicesEnd, leansEnd);
  for (const { queues: own, workers, leans } of jobs) {
    end = Math.max(own ? pile([own], xs, y, SERVICE, 0) : 0, pile(workers, xw, y, WORKER, APART), pile(leans, xl, y + 12, LEAN, UNDER), pile(clocks, EDGE, y, CALLER, UNDER));
    y = end + DOWN;
  }

  /** Where a trouble comes into a worker, and so where it goes out of it. */
  const enters = new Map<string, number>();
  const order = { blue: 0, bad: 1, silent: 2 };
  const turning: { tie: Tie; key: string; edge: number; from: number; to: number }[] = [];
  for (const tie of city.ties.toSorted((a, b) => (boxes.get(a.from)?.x ?? 0) - (boxes.get(b.from)?.x ?? 0) || order[a.tone] - order[b.tone])) {
    const [a, b] = [boxes.get(tie.from), boxes.get(tie.to)];
    if (!a || !b) continue;
    const key = `${tie.from} ${tie.tone}${tie.row ?? ""}`;
    // One stands under the other: straight down, or beside what is between them.
    if (a.x === b.x) {
      const [over, under] = a.y < b.y ? [a, b] : [b, a];
      const middle = a.x + a.w / 2;
      const isNext = ![...boxes.values()].some((one) => one.x === a.x && one.y > over.y && one.y < under.y);
      if (isNext) wire(tie, a === over ? [[middle, foot(a)], [middle, b.y]] : [[middle, a.y], [middle, foot(b)]]);
      else { const x = right(a) + TRACK; wire(tie, [[right(a), foot(a) - LINE / 2], [x, foot(a) - LINE / 2], [x, b.y - APART / 2], [middle, b.y - APART / 2], [middle, b.y]]); }
      continue;
    }
    if (b.x < a.x) {
      // Back to what is on its left: under everything.
      const x = right(a) + TRACK;
      const low = end + DOWN / 2;
      wire(tie, [[right(a), a.y + PORT], [x, a.y + PORT], [x, low], [b.x - TRACK, low], [b.x - TRACK, b.y + PORT], [b.x, b.y + PORT]]);
      continue;
    }
    const block = city.blocks.get(tie.from)!;
    const isIn = (at: number, box: Box) => at >= box.y + 8 && at <= foot(box) - 8;
    const out = tie.row ? a.y + lineOf(block, tie.row) : tie.tone === "bad" ? (enters.get(tie.from) ?? a.y + factsOf(block)) : a.y + PORT;
    // Into its header, or by its foot when it comes from under a tall one.
    const into = b.h > HEAD * 3 && out > foot(b) ? foot(b) - LINE / 2 : b.y + PORT;
    const level = tie.tone === "silent" && isIn(into, a) ? into : tie.row && isIn(out, b) ? out : null;
    if (tie.tone === "bad") enters.set(tie.to, level ?? into);
    if (level !== null) { wire(tie, [[right(a), level], [b.x, level]]); continue; }
    turning.push({ tie, key: b.x === xs ? tie.to : key, edge: b.x, from: out, to: into });
  }
  const tracks = tracksOf(turning);
  for (const { tie, key, edge, from, to } of turning) { const x = tracks.get(`${edge} ${key}`)!; wire(tie, [[right(boxes.get(tie.from)!), from], [x, from], [x, to], [edge, to]]); }
  const all = [...boxes.values()];
  return { boxes, called: [], shared: [], wires, width: Math.max(0, ...all.map(right)) + EDGE, height: Math.max(0, ...all.map(foot)) + EDGE };
}

/* ---- Many services: one street each, and what they share along all of them. ---- */

const HOLDS = (street: Street) => [street.service, street.queues, ...street.workers, ...street.leans].filter((block) => block !== undefined);

function along(city: City, { boxes, put, pile, wires, wire }: Pen): Plan {
  // The busiest first. One that has nothing of its own waits for the next two like it, and they stand side by side.
  const lines: Street[][] = [];
  let beside: Street[] = [];
  for (const street of city.streets) {
    if (HOLDS(street).length > 1 || !street.service) lines.push([street]);
    else if (beside.length && beside.length < BESIDE) beside.push(street);
    else lines.push(beside = [street]);
  }
  const wideOf = ({ block }: Column) => (block.icon === "database" ? ALONG.store : ALONG.other);
  const calledEnd = EDGE + city.called.length * ALONG.caller;
  const xs = calledEnd + (city.called.length ? ACROSS : 0);
  const headed = Math.max(0, ...[...city.called, ...city.shared].map(({ block }) => tallOf(block)));
  const top = EDGE + (headed ? headed + APART : 0);

  /* Each street from left to right, as high as its highest block. */
  const tall: { y: number; h: number; /** Where the road to what all use runs, under what stands beside the service. */ low: number }[] = [];
  let y = top;
  for (const line of lines) {
    let end = y;
    line.forEach((street, i) => {
      let x = xs + i * (SERVICE + ACROSS);
      const next = (w: number) => { x += w + ACROSS; };
      if (street.service) { end = Math.max(end, foot(put(street.service, x, y, SERVICE))); next(SERVICE); }
      if (street.queues) { end = Math.max(end, foot(put(street.queues, x, y, SERVICE))); next(SERVICE); }
      if (street.workers.length) { end = Math.max(end, pile(street.workers, x, y, WORKER, APART)); next(WORKER); }
      if (street.leans.length) { end = Math.max(end, pile(street.leans, x, y, LEAN, UNDER)); next(LEAN); }
    });
    const [{ service }, others] = [line[0]!, HOLDS(line[0]!).slice(1).map(({ id }) => foot(boxes.get(id)!))];
    const under = Math.max(y, ...others);
    const low = service && end - LINE / 2 > under + 8 ? end - LINE / 2 : under + APART;
    end = Math.max(end, city.shared.length && others.length ? low + PORT : 0);
    tall.push({ y, h: end - y, low });
    y = end + DOWN;
  }
  const last = y - DOWN;
  const edge = Math.max(xs, ...[...boxes.values()].map(right));
  const xr = edge + ACROSS;

  /* What runs along them: a part for each street, three one under the other where three stand side by side. */
  const partOf = (street: string, side: "called" | "shared"): Box | null => {
    const at = lines.findIndex((line) => line.some(({ id }) => id === street));
    const line = lines[at];
    if (!line) return null;
    const nth = line.findIndex(({ id }) => id === street);
    const h = (tall[at]!.h - (line.length - 1) * UNDER) / line.length;
    // The nearest to the edge has the straight wire: the first on the left, the last on the right.
    const place = side === "called" ? nth : line.length - 1 - nth;
    return { x: 0, w: 0, y: tall[at]!.y + place * (h + UNDER), h };
  };
  const columns = (all: readonly Column[], from: number, side: "called" | "shared"): Placed[] => {
    let x = from;
    return all.map((column) => {
      const w = side === "called" ? ALONG.caller : wideOf(column);
      const box = { x, y: EDGE, w, h: last - EDGE };
      boxes.set(column.block.id, box);
      const parts = new Map([...column.parts.keys()].flatMap((street) => { const part = partOf(street, side); return part ? [[street, { ...part, x, w }] as const] : []; }));
      x += w;
      return { column, box, parts };
    });
  };
  const called = columns(city.called, EDGE, "called");
  const shared = columns(city.shared, xr, "shared");

  /* The roads. */
  const [callsAt, sharesAt] = [new Set(called.map(({ column }) => column.block.id)), new Set(shared.map(({ column }) => column.block.id))];
  const lineAt = new Map(lines.flatMap((line, at) => line.flatMap((street) => HOLDS(street).map((block) => [block.id, { at, street, nth: line.indexOf(street) }] as const))));
  const roads = new Map<string, number>();
  /** Which of the few roads of a room is this one's: those that go to the same place share it. */
  const roadOf = (room: string, key: string, most: number) => { const known = [...roads.keys()].filter((one) => one.startsWith(`${room} `)); const name = `${room} ${key}`; if (!roads.has(name)) roads.set(name, known.length % most); return roads.get(name)!; };
  const overOf = (at: number, key: string) => tall[at]!.y - DOWN / 2 + (roadOf(`over ${at}`, key, 5) - 2) * 6;
  const leftOf = (key: string) => xs - 20 - roadOf("left", key, 5) * 8;
  const gather = new Map<string, Tie>();
  for (const tie of city.ties) {
    const one = callsAt.has(tie.from) && !callsAt.has(tie.to) ? { ...tie, from: "called" } : sharesAt.has(tie.to) ? { ...tie, to: "shared" } : tie;
    const key = `${one.from}>${one.to} ${one.tone} ${one.row ?? ""}`;
    const known = gather.get(key);
    gather.set(key, known ? { ...known, rate: known.rate + one.rate, failed: known.failed + one.failed } : one);
  }
  for (const tie of [...gather.values()].toSorted((a, b) => Number(a.tone !== "blue") - Number(b.tone !== "blue"))) {
    const [a, b] = [boxes.get(tie.from), boxes.get(tie.to)];
    const [from, to] = [lineAt.get(tie.from), lineAt.get(tie.to)];
    if (tie.from === "called" && b && to) {
      const part = partOf(to.street.id, "called")!;
      const out = part.y + PORT;
      if (b.x === xs) { wire(tie, [[calledEnd, out], [xs - 20, out], [xs - 20, b.y + PORT], [xs, b.y + PORT]]); continue; }
      const [turn, over] = [xs - 20 - to.nth * 8, overOf(to.at, tie.to)];
      wire(tie, [[calledEnd, out], [turn, out], [turn, over], [b.x - 20, over], [b.x - 20, b.y + PORT], [b.x, b.y + PORT]]);
      continue;
    }
    if (tie.to === "shared" && a && from) {
      const part = partOf(from.street.id, "shared")!;
      const own = lines[from.at]!;
      if (own.length > 1) {
        // Three side by side: the last one goes straight, the others pass under the ones after them.
        const back = own.length - 1 - from.nth;
        const into = part.y + PORT;
        if (!back) { wire(tie, [[right(a), into], [xr, into]]); continue; }
        const under = tall[from.at]!.y + tall[from.at]!.h + 14 + back * 8;
        wire(tie, [[right(a), a.y + PORT], [right(a) + 20, a.y + PORT], [right(a) + 20, under], [xr - 36 + back * 10, under], [xr - 36 + back * 10, into], [xr, into]]);
        continue;
      }
      const beside = HOLDS(from.street).map(({ id }) => boxes.get(id)!).filter((box) => box.x > a.x);
      if (!beside.length) { const out = a.y + PORT; wire(tie, [[right(a), out], [xr, out]]); continue; }
      // Under what stands beside it, on the one road of its street.
      const { low } = tall[from.at]!;
      const out = low <= foot(a) - 8 ? low : a.y + PORT;
      wire(tie, [[right(a), out], [right(a) + 28, out], [right(a) + 28, low], [xr, low]]);
      continue;
    }
    if (!a || !b || !from || !to) continue;
    const block = city.blocks.get(tie.from)!;
    const out = a.y + (tie.row ? lineOf(block, tie.row) : PORT);
    const into = b.y + PORT;
    if (from.street === to.street && b.x > a.x) {
      const passes = HOLDS(from.street).some(({ id }) => { const box = boxes.get(id)!; return box.x > a.x && box.x < b.x; });
      if (tie.row && out >= b.y + 8 && out <= foot(b) - 8) wire(tie, [[right(a), out], [b.x, out]]);
      else if (!passes) { const x = b.x - 32 - (tie.tone === "blue" ? 0 : TRACK); wire(tie, [[right(a), out], [x, out], [x, into], [b.x, into]]); }
      else { const over = overOf(from.at, tie.from); const x = right(a) + 20; wire(tie, [[right(a), out], [x, out], [x, over], [b.x - 20, over], [b.x - 20, into], [b.x, into]]); }
      continue;
    }
    // To another street: along its own, down the left, and into the other one.
    // What one service asks of many has one road, and so has what many put in one queue.
    const key = to.street.service && b.x === boxes.get(to.street.service.id)!.x ? tie.from : tie.to;
    const [x, over, down] = [right(a) + 12, overOf(from.at + (from.at + 1 < tall.length ? 1 : 0), key), leftOf(key)];
    const last = from.at + 1 < tall.length ? over : foot(a) + DOWN / 2;
    if (b.x === xs) wire(tie, [[right(a), out], [x, out], [x, last], [down, last], [down, into], [b.x, into]]);
    else { const near = overOf(to.at, key); wire(tie, [[right(a), out], [x, out], [x, last], [down, last], [down, near], [b.x - 12, near], [b.x - 12, into], [b.x, into]]); }
  }
  const wide = shared.length ? right(shared.at(-1)!.box) : edge;
  return { boxes, called, shared, wires, width: wide + EDGE, height: last + EDGE };
}
