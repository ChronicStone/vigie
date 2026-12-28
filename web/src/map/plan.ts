import type { Block, City, Column, Street, Tie } from "./city.ts";

/**
 * Where everything stands, worked out from what there is and from nothing else: the same city always has the same plan.
 * Streets stand side by side in rows, each read from left to right, and what many use runs along all of them. A wire runs in the
 * room between two blocks or between two rows, never over a block.
 */
export interface Box { x: number; y: number; w: number; h: number }
export interface Wire { id: string; from: string; to: string; tone: Tie["tone"]; rate: number; points: readonly (readonly [x: number, y: number])[]; /** Its own way in full, where it shares a road with others: drawn when it is the one that is read. */ own?: readonly (readonly [x: number, y: number])[] }
export interface Placed { column: Column; box: Box; parts: ReadonlyMap<string, Box> }
export interface Plan { boxes: ReadonlyMap<string, Box>; called: Placed[]; shared: Placed[]; wires: Wire[]; /** Where each row begins. */ rows: readonly number[]; width: number; height: number }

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
const ALONG = { caller: 156, store: 216, other: 184 };
/** In a city: how wide a row is at least, how many streets it takes at most, and about how high one is with its lanes. */
const [ROW, MOST, STOREY] = [1500, 7, 380];
/** The road over a row, how far above its blocks, and the room for it. Under the row one lane beside the other. The least of a part of what they share. */
const [ROOF, ABOVE, LANE, PART] = [20, 48, 8, 40];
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
  const wire = ({ from, to, tone, rate, row }: Tie, points: readonly Point[], own?: readonly Point[]) => void wires.push({ id: `${from}>${to}${row ? ` ${row}` : ""}${tone === "blue" ? "" : ` ${tone}`}`, from, to, tone, rate, points: straight(points), ...(own && { own: straight(own) }) });
  const plan = city.shared.length || city.called.length || city.streets.filter(({ service }) => service).length > 2 ? along : compact;
  return plan(city, { boxes, put, pile, wires, wire });
}
type Pen = { boxes: Map<string, Box>; put: (block: Block, x: number, y: number, w: number) => Box; pile: (blocks: readonly Block[], x: number, y: number, w: number, gap: number) => number; wires: Wire[]; wire: (tie: Tie, points: readonly Point[], own?: readonly Point[]) => void };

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
  const starts = [EDGE];
  for (const { queues: own, workers, leans } of jobs) {
    starts.push(y);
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
  return { boxes, called: [], shared: [], wires, rows: starts, width: Math.max(0, ...all.map(right)) + EDGE, height: Math.max(0, ...all.map(foot)) + EDGE };
}

/* ---- Many services: streets side by side in rows, and what they share along all of them. ---- */

const HOLDS = (street: Street) => [street.service, street.queues, ...street.workers, ...street.leans].filter((block) => block !== undefined);
const wideOf = ({ service, queues, workers, leans }: Street) => [service && SERVICE, queues && SERVICE, workers.length && WORKER, leans.length && LEAN].reduce<number>((sum, w) => (w ? sum + (sum ? ACROSS : 0) + w : sum), 0);
/** A row takes the first streets that fit in it, the busiest first. The city grows as wide as it takes to be no higher than twice its width. */
function rowsOf(streets: readonly Street[]): Street[][] {
  for (let room = ROW; ; room *= 1.2) {
    const rows: { room: number; streets: Street[] }[] = [];
    for (const street of streets) {
      const w = wideOf(street) + ACROSS;
      const row = rows.find((one) => one.room >= w - ACROSS && one.streets.length < MOST);
      if (row) { row.streets.push(street); row.room -= w; } else rows.push({ room: room - w, streets: [street] });
    }
    if (rows.length * STOREY <= room * 2 || rows.length < 2) return rows.map((one) => one.streets);
  }
}

function along(city: City, { boxes, put, pile, wires, wire }: Pen): Plan {
  const services = city.streets.filter(({ service }) => service);
  const rows = [...rowsOf(services), ...city.streets.filter(({ service }) => !service).map((street) => [street])];
  const rowOf = new Map(rows.flatMap((row, at) => row.map((street, nth) => [street.id, { at, nth }] as const)));
  const streetOf = new Map(city.streets.flatMap((street) => HOLDS(street).map((block) => [block.id, street.id] as const)));
  const calledEnd = EDGE + city.called.length * ALONG.caller;
  const xs = calledEnd + (city.called.length ? ACROSS : 0);
  const [callsAt, sharesAt] = [new Set(city.called.map(({ block }) => block.id)), new Set(city.shared.map(({ block }) => block.id))];

  /* Under each row its lanes: one that all its streets share, to what they share, and one for each of them that goes wrong there. */
  const lanesOf = new Map(rows.map((row, at) => {
    const asks = (id: string, isWrong: boolean) => city.ties.some((tie) => sharesAt.has(tie.to) && streetOf.get(tie.from) === id && (tie.tone !== "blue") === isWrong);
    const own = [...(row.some(({ id }) => asks(id, false)) ? ["shared"] : []), ...row.toReversed().filter(({ id }) => asks(id, true)).map(({ id }) => id)];
    // What a service asks of another one leaves its row under all of them.
    const leaves = city.ties.some((tie) => rowOf.get(streetOf.get(tie.from) ?? "")?.at === at && streetOf.has(tie.to) && streetOf.get(tie.to) !== streetOf.get(tie.from));
    return [at, [...own, ...(leaves ? ["away"] : [])]] as const;
  }));

  /* The rows, from left to right and from the top down. */
  const headed = Math.max(0, ...[...city.called, ...city.shared].map(({ block }) => tallOf(block)));
  const lines: { y: number; h: number; foot: number }[] = [];
  let y = EDGE + (headed ? headed + ABOVE : 0);
  for (const [at, row] of rows.entries()) {
    y += ABOVE;
    let [x, end] = [xs, y];
    for (const { service, queues, workers, leans } of row) {
      if (service) { end = Math.max(end, foot(put(service, x, y, SERVICE))); x += SERVICE + ACROSS; }
      if (queues) { end = Math.max(end, foot(put(queues, x, y, SERVICE))); x += SERVICE + ACROSS; }
      if (workers.length) { end = Math.max(end, pile(workers, x, y, WORKER, APART)); x += WORKER + ACROSS; }
      if (leans.length) { end = Math.max(end, pile(leans, x, y, LEAN, UNDER)); x += LEAN + ACROSS; }
    }
    const h = Math.max(end - y, row.length * PART);
    lines.push({ y, h, foot: end });
    y += h + LANE * 2 + lanesOf.get(at)!.length * LANE + LANE;
  }
  const last = y;
  const edge = Math.max(xs, ...[...boxes.values()].map(right));
  const xr = edge + ACROSS;
  const laneAt = (at: number, key: string) => lines[at]!.foot + LANE * 2 + Math.max(0, lanesOf.get(at)!.indexOf(key)) * LANE;
  /** The one road along the top of a row: everything comes into its blocks from there. */
  const roofOf = (at: number) => lines[at]!.y - ROOF;

  /* What runs along them: in each row a part for each of its streets, the last one on top, so that no lane crosses another. */
  const partOf = (street: string): Box => {
    const { at, nth } = rowOf.get(street)!;
    const row = rows[at]!;
    const h = (lines[at]!.h + ROOF) / row.length;
    return { x: 0, w: 0, y: lines[at]!.y - ROOF - PORT + 1 + (row.length - 1 - nth) * h, h };
  };
  const columns = (all: readonly Column[], from: number, wide: (column: Column) => number): Placed[] => {
    let x = from;
    return all.map((column) => {
      const w = wide(column);
      const box = { x, y: EDGE, w, h: last - EDGE };
      boxes.set(column.block.id, box);
      x += w;
      return { column, box, parts: new Map([...column.parts.keys()].filter((street) => rowOf.has(street)).map((street) => [street, { ...partOf(street), x: box.x, w }] as const)) };
    });
  };
  const called = columns(city.called, EDGE, () => ALONG.caller);
  const shared = columns(city.shared, xr, ({ block }) => (block.icon === "database" ? ALONG.store : ALONG.other));

  /* The wires. From several callers to a street, or from it to several stores, goes one. */
  const gather = new Map<string, Tie>();
  for (const tie of city.ties) {
    const one = callsAt.has(tie.from) && !callsAt.has(tie.to) ? { ...tie, from: "called" } : sharesAt.has(tie.to) ? { ...tie, to: "shared" } : tie;
    const key = `${one.from}>${one.to} ${one.tone} ${one.row ?? ""}`;
    const known = gather.get(key);
    gather.set(key, known ? { ...known, rate: known.rate + one.rate, failed: known.failed + one.failed } : one);
  }
  const middle = (box: Box) => box.x + Math.round(box.w / 2);
  for (const tie of [...gather.values()].toSorted((a, b) => Number(a.tone !== "blue") - Number(b.tone !== "blue"))) {
    const [a, b] = [boxes.get(tie.from), boxes.get(tie.to)];
    const [from, to] = [rowOf.get(streetOf.get(tie.from) ?? ""), rowOf.get(streetOf.get(tie.to) ?? "")];
    if (tie.from === "called" && b && to) { const roof = roofOf(to.at); wire(tie, [[calledEnd, roof], [middle(b), roof], [middle(b), b.y]]); continue; }
    if (tie.to === "shared" && a && from) {
      const [street, wrong] = [streetOf.get(tie.from)!, tie.tone !== "blue"];
      const key = wrong ? street : "shared";
      const lane = laneAt(from.at, key);
      const turn = xr - ACROSS + 16 + (lanesOf.get(from.at)!.indexOf(key) % 6) * LANE;
      const row = rows[from.at]!;
      // One that stands on another goes out beside it.
      const isOver = [...boxes.values()].some((box) => box.x === a.x && box.y > a.y && box.y < lines[from.at]!.foot);
      const down = isOver ? right(a) + (wrong ? TRACK : LANE) : middle(a) + (wrong ? LANE * 2 : 0);
      const leaves = [...(isOver ? [[right(a), foot(a) - LINE / 2], [down, foot(a) - LINE / 2]] as const : [[down, foot(a)]] as const), [down, lane]] as const;
      const goes = (at: number): Point[] => [...leaves, [turn, lane], [turn, at], [xr, at]];
      const into = partOf(street).y + PORT;
      if (wrong) wire(tie, goes(into + LANE));
      // The road goes in once, at the head of the row: its streets are listed there.
      else wire(tie, goes(partOf(row.at(-1)!.id).y + PORT), goes(into));
      continue;
    }
    if (!a || !b || !from || !to) continue;
    if (streetOf.get(tie.from) !== streetOf.get(tie.to)) {
      // To another street: out under its own row, along the one road on the left, and in from above.
      const [away, down, roof] = [laneAt(from.at, "away"), middle(a) - LANE * 2, roofOf(to.at)];
      wire(tie, [[down, foot(a)], [down, away], [xs - ACROSS / 2, away], [xs - ACROSS / 2, roof], [middle(b), roof], [middle(b), b.y]]);
      continue;
    }
    if (b.x < a.x) { const roof = roofOf(from.at); wire(tie, [[middle(a), a.y], [middle(a), roof], [middle(b), roof], [middle(b), b.y]]); continue; }
    const out = a.y + (tie.row ? lineOf(city.blocks.get(tie.from)!, tie.row) : PORT);
    const into = b.y + PORT;
    const x = b.x - 32 - (tie.tone === "blue" ? 0 : TRACK);
    const between = [...boxes].filter(([id, box]) => streetOf.get(id) === streetOf.get(tie.from) && box.x > a.x && box.x < b.x).map(([, box]) => foot(box));
    if (tie.row && out >= b.y + 8 && out <= foot(b) - 8) wire(tie, [[right(a), out], [b.x, out]]);
    else if (!between.length) wire(tie, [[right(a), out], [x, out], [x, into], [b.x, into]]);
    else {
      // Under what stands between them: at the height of its last line, or lower when that is taken.
      const free = Math.max(...between) + 12;
      const low = Math.max(free, foot(a) - LINE / 2);
      const start = Math.min(low, foot(a) - LINE / 2);
      wire(tie, [[right(a), start], [right(a) + 20, start], [right(a) + 20, low], [x, low], [x, into], [b.x, into]]);
    }
  }
  return { boxes, called, shared, wires, rows: lines.map((line) => line.y), width: (shared.length ? right(shared.at(-1)!.box) : edge) + EDGE, height: last + EDGE };
}
