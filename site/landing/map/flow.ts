import type { Place, TrafficMap } from "../../../server/api/map.ts";
import type { Kind } from "../../../web/src/kit/index.ts";
import { count, rate as perMinute } from "../../../web/src/lib/say.ts";
import { figureOf, shapeOf, total } from "./words.ts";

/**
 * The drawing, worked out once for a size: five columns of rows, and a ribbon for all that goes from one row to another.
 * What happens during the request is on top, what happens after it is at the bottom, and trouble stands at the bottom of its
 * column, so the red runs flat to the right and crosses nothing.
 */
export interface Row {
  id: string;
  name: string;
  figure: string;
  bad: boolean;
  /** Its name does not fit its line. */
  cut: boolean;
  /** The places it stands for: itself, or all those that did not fit. */
  holds: readonly string[];
  /** Where those that did not fit are listed. */
  list?: string;
  x: number; y: number; w: number; h: number;
  column: number;
}
/** A block of the sheet: rows under one name, or a row that stands alone and shows its icon. */
export interface Band { id: string; title?: string; aside?: string; icon: Kind; rows: Row[]; x: number; y: number; w: number; /** The service that is open, when others can be. */ closes?: true }
export interface Ribbon {
  id: string;
  from: string; to: string;
  rate: number;
  /** The part that failed. */
  failed: number;
  bad: boolean;
  /** How many stand still at its door. */
  waits: number;
  dead: boolean;
  w: number;
  x0: number; y0: number; x1: number; y1: number;
  /** It rises first to here, to pass over the queues. */
  via?: { x: number; y: number };
}
export interface Sheet { bands: Band[]; rows: Map<string, Row>; ribbons: Ribbon[]; /** The row that stands for a place. */ rowOf: Map<string, string>; /** Queues whose jobs put work in another queue: in one column, so no ribbon. */ after: readonly { from: string; to: string }[]; through: ReadonlyMap<string, ReadonlySet<string>>; height: number; width: number }
export interface Size { width: number; height: number; /** How wide a word is, in px. */ measure?: (text: string) => number }

const HEAD = 40;
const ROW = 44;
const GAP = 16;
/** Under this width the callers go away: what matters is on the right. */
const NARROW = 1000;
/** What the ribbons need between the five columns, all together. */
const LEAST = 150;
/** What a lean drawing keeps between its columns. With less room it slides sideways. */
const BETWEEN = [0, 24, 14, 18] as const;
const [THIN, LEAN, WIDE] = [2, 4, 40];
/** What waits is the news of the page: its way is never a thread. */
const STUCK = 26;
/** Air between two ribbons on the edge of a row. */
const AIR = 1;
const clamp = (value: number, least: number, most: number) => Math.min(most, Math.max(least, value));
const typical = (text: string) => text.length * 7.3;

/** Everything but the size: which rows, in which order, and what goes between them. */
export function flowOf(map: TrafficMap, open?: string) {
  const { minutes } = map;
  const places = new Map(map.places.map((place) => [place.id, place]));
  const rate = (place: Place) => total(place.calls) / minutes;
  const services = map.places.filter(({ kind, id }) => kind === "service" && map.places.some((one) => one.kind === "module" && one.in === id));
  const service = services.find(({ id }) => id === open) ?? (services.length > 1 ? null : services[0] ?? null);
  const code = service ? map.places.filter((place) => place.kind === "module" && place.in === service.id) : services;
  const coded = new Set(code.map(({ id }) => id));
  /** A module stands in its service while its service is shut. */
  const seat = (id: string): string | null => {
    const place = places.get(id);
    if (!place) return null;
    if (place.kind === "module") return service ? (coded.has(id) ? id : null) : place.in!;
    // Beside the open service, another one is something it leans on.
    return place.id === service?.id ? null : id;
  };

  const queues = map.places.filter(({ kind }) => kind === "queue");
  const workers = map.places.filter(({ kind }) => kind === "worker");
  const stopped = new Set(workers.filter(({ trouble }) => trouble).map(({ id }) => id));
  /** A worker that stopped is drawn with what it holds, not with all it once did. */
  const held = new Map(queues.filter(({ trouble }) => trouble?.by && stopped.has(trouble.by)).map((queue) => [queue.id, queue.trouble!.by!]));
  const asks = new Map<string, Set<string>>();
  for (const { queue, to } of map.through) asks.set(queue, (asks.get(queue) ?? new Set()).add(to));

  const links = new Map<string, { from: string; to: string; calls: number; failed: number }>();
  const add = (from: string | null, to: string | null, calls: number, failed: number) => {
    if (!from || !to || from === to) return;
    const known = links.get(`${from}>${to}`) ?? { from, to, calls: 0, failed: 0 };
    links.set(`${from}>${to}`, { from, to, calls: known.calls + calls, failed: known.failed + failed });
  };
  for (const { from, to, calls, failed } of map.ribbons) {
    const [a, b] = [places.get(from), places.get(to)];
    if (!a || !b) continue;
    if (a.kind === "queue" && b.kind === "worker" && (held.get(from) ?? to) !== to) continue;
    if (stopped.has(to) && held.get(from) !== to) continue;
    if (stopped.has(from) && !(b.kind === "provider" && [...held].some(([queue, by]) => by === from && asks.get(queue)?.has(to)))) continue;
    add(seat(from), seat(to), calls, failed);
  }
  // A queue whose worker stopped before the period began has nothing on its way out: the way is drawn all the same.
  for (const [queue, by] of held) add(queue, by, 0, 0);

  return { map, minutes, places, rate, service, several: services.length > 1, code, queues, workers, stopped, held, asks, links: [...links.values()], seat };
}
export type Flow = ReturnType<typeof flowOf>;

const LISTS = { module: "/services/routes", service: "/services/list", queue: "/jobs", worker: "/jobs/workers", table: "/services/database?what=tables", provider: "/services/providers", caller: "/customers" } as const;

/** Between the code and what it puts off, when there is room for more. */
const APART = 88;
/** What a system asks for with all its rows at ease. A small one is not pulled apart to fill the window. */
function easeOf({ map, queues, code, workers }: Flow) {
  if (!queues.length) return Number.POSITIVE_INFINITY;
  const some = (kind: Place["kind"], most: number) => Math.min(most, map.places.filter((place) => place.kind === kind).length);
  const leans = some("database", 9) * (HEAD + GAP) + some("table", 12) * 56 + (some("cache", 4) + some("provider", 4)) * (ROW + GAP);
  const later = Math.max(Math.min(queues.length, 6), Math.min(workers.length, 6)) * (ROW + 6);
  return 48 + Math.max(HEAD + Math.min(code.length, 13) * 52, leans) + APART + HEAD + later;
}

export function sheetOf(flow: Flow, { width: room, height: window, measure = typical }: Size): Sheet {
  const H = Math.min(window, easeOf(flow));
  const EDGE = room < NARROW ? 12 : 24;
  const { map, minutes, places, rate, service, several, stopped, asks } = flow;
  let narrow = room < NARROW;
  const bottom = H - EDGE;

  /* Which rows. Those in trouble and the busiest stay, the rest is one row that opens their list. */
  type Pick = { id: string; name: string; figure: string; bad: boolean; holds: string[]; list?: string };
  const pick = (one: Place): Pick => ({ id: one.id, name: one.name, figure: figureOf(one, minutes), bad: Boolean(one.trouble), holds: [one.id] });
  const few = (all: readonly Place[], most: number, kind: keyof typeof LISTS): { shown: Place[]; rest: Pick | null } => {
    if (all.length <= most) return { shown: [...all], rest: null };
    const busy = (one: Place) => rate(one) + (one.waiting ?? 0);
    const kept = new Set(all.toSorted((a, b) => Number(Boolean(b.trouble)) - Number(Boolean(a.trouble)) || busy(b) - busy(a)).slice(0, Math.max(1, most - 1)));
    const left = all.filter((one) => !kept.has(one));
    const sum = kind === "queue" ? count(left.reduce((many, { waiting = 0 }) => many + waiting, 0)) : perMinute(left.reduce((many, one) => many + rate(one), 0));
    return { shown: all.filter((one) => kept.has(one)), rest: { id: `more:${kind}`, name: `${left.length} more`, figure: sum, bad: false, holds: left.map(({ id }) => id), list: LISTS[kind] } };
  };
  const late = flow.queues.length > 0;
  // Those where something happens. The quiet ones are in the list.
  const stirs = (one: Place) => Boolean(one.trouble) || (one.waiting ?? 0) + rate(one) >= 1;
  const lively = Math.max(3, flow.queues.filter(stirs).length + 1);
  const queued = few(flow.queues, Math.min(lively, clamp(Math.floor((H * 0.4 - HEAD) / ROW), 3, 6)), "queue");
  // As deep as the longer of the two: the queues, or those that work on them.
  const [waiting, hands] = [queued.shown.length + (queued.rest ? 1 : 0), Math.min(flow.workers.length, 3)];
  const deep = late ? HEAD + Math.max(waiting * ROW, hands * ROW + (hands - 1) * 6) : 0;
  /** Where the queues begin. Above it nothing stands between the code and what it leans on. */
  const low = late ? bottom - deep : bottom + GAP;
  const coded = few(flow.code, Math.min(13, Math.max(4, Math.floor((bottom - EDGE - HEAD - (late ? 90 : 0)) / 36))), service ? "module" : "service");
  const working = few(flow.workers, Math.max(2, Math.floor((deep - HEAD + 6) / (ROW + 6))), "worker");

  /** How much of what enters a place comes from the workers. */
  const into = (id: string) => flow.links.filter(({ to }) => to === id);
  const laterOnly = (id: string) => { const all = into(id); return total(all.filter(({ from }) => places.get(from)?.kind === "worker").map(({ calls }) => calls)) > total(all.map(({ calls }) => calls)) / 2; };
  const leans = map.places.filter(({ kind, id }) => (kind === "cache" || kind === "provider" || (kind === "service" && Boolean(service) && id !== service!.id)) && into(id).length);
  const base = map.places.filter(({ kind, id }) => kind === "database" && map.places.some((place) => place.in === id && into(place.id).length));
  const tables = new Map(base.map((one) => [one.id, map.places.filter((place) => place.kind === "table" && place.in === one.id && into(place.id).length)]));
  const holds = (space: number) => Math.max(1, Math.floor((space + GAP) / (ROW + GAP)));
  const later = few(late ? leans.filter(({ kind, id }) => kind === "provider" && laterOnly(id)) : [], holds(deep - HEAD), "provider");
  const above = low - GAP - EDGE;
  const during = few(leans.filter((one) => !later.shown.includes(one) && !later.rest?.holds.includes(one.id)), Math.min(4, holds(above - base.length * (HEAD + 3 * 36 + GAP))), "provider");
  if (during.rest && later.rest) Object.assign(during.rest, { id: "more:during" });
  const beside = (during.shown.length + (during.rest ? 1 : 0)) * (ROW + GAP);
  const each = base.length ? (above - beside - (base.length - 1) * GAP) / base.length : 0;
  const stores = base.map((store) => ({ store, ...few(tables.get(store.id)!, clamp(Math.floor((each - HEAD) / 36), 2, 6), "table") }));
  for (const one of stores) if (one.rest) one.rest.id = `more:${one.store.id}`;

  const rowOf = new Map<string, string>();
  const seated = (rows: readonly Place[], rest: Pick | null) => { for (const { id } of rows) rowOf.set(id, id); for (const id of rest?.holds ?? []) rowOf.set(id, rest!.id); };
  for (const { shown, rest } of [queued, coded, working, later, during, ...stores]) seated(shown, rest);
  const callers = few(map.places.filter(({ kind }) => kind === "caller"), 5, "caller");
  if (!narrow) seated(callers.shown, callers.rest);

  /* What goes between the rows. */
  type Way = { from: string; to: string; calls: number; failed: number };
  const ways = new Map<string, Way>();
  for (const { from, to, calls, failed } of flow.links) {
    const [a, b] = [rowOf.get(from), rowOf.get(to)];
    if (!a || !b || a === b) continue;
    const known = ways.get(`${a}>${b}`) ?? { from: a, to: b, calls: 0, failed: 0 };
    ways.set(`${a}>${b}`, { from: a, to: b, calls: known.calls + calls, failed: known.failed + failed });
  }
  const inOrder = (id: string) => places.get(id)?.kind === "queue" || id === "more:queue";
  const after = [...ways.values()].filter(({ from, to }) => inOrder(from) && inOrder(to));
  let all = [...ways.values()].filter((way) => !after.includes(way));

  /* Their order: each beside what it is tied to, trouble last. */
  const order = new Map<string, number>();
  const pull = (id: string, side: "from" | "to", most: number) => {
    let [sum, weight] = [0, 0];
    for (const way of all) {
      if (way[side] !== id) continue;
      const other = order.get(side === "from" ? way.to : way.from);
      if (other === undefined) continue;
      const heavy = Math.sqrt(way.calls) + 0.01;
      [sum, weight] = [sum + other * heavy, weight + heavy];
    }
    return weight ? sum / weight : most;
  };
  /** A rate that wavers does not make two rows change places. */
  const step = (one: Place) => Math.round(Math.log2(rate(one) + 0.01));
  const sorted = (rows: readonly Place[], by: (one: Place) => number) => rows.map((one) => ({ one, by: Math.round(by(one) * 20) })).toSorted((a, b) => a.by - b.by || step(b.one) - step(a.one) || a.one.name.localeCompare(b.one.name)).map(({ one }) => one);
  const calm = (rows: readonly Place[]) => [...rows.filter(({ trouble }) => !trouble), ...rows.filter(({ trouble }) => trouble)];
  // First by what they lean on: a store on top, then the providers, then the queues.
  stores.forEach(({ store, shown, rest }, i) => { for (const id of [store.id, ...shown.map((one) => one.id), ...(rest ? [rest.id] : [])]) order.set(id, i * 0.3); });
  during.shown.forEach(({ id, kind }) => order.set(id, kind === "cache" ? 1 : 1.6));
  if (during.rest) order.set(during.rest.id, 1.8);
  queued.shown.forEach(({ id }) => order.set(id, 6));
  if (queued.rest) order.set(queued.rest.id, 6);
  const codeRows = sorted(coded.shown, ({ id }) => pull(id, "from", 0));
  [...codeRows.map(({ id }) => id), ...(coded.rest ? [coded.rest.id] : [])].forEach((id, i) => order.set(id, i));
  for (const one of stores) one.shown = sorted(one.shown, ({ id }) => pull(id, "to", 99));
  const queueRows = calm(sorted(queued.shown, ({ id }) => pull(id, "to", 99))).toSorted((a, b) => Number(Boolean(a.trouble && stopped.has(a.trouble.by ?? ""))) - Number(Boolean(b.trouble && stopped.has(b.trouble.by ?? ""))));
  [...queueRows.map(({ id }) => id), ...(queued.rest ? [queued.rest.id] : [])].forEach((id, i) => order.set(id, i));
  const workerRows = calm(sorted(working.shown, ({ id }) => pull(id, "to", 99)));
  [...workerRows.map(({ id }) => id), ...(working.rest ? [working.rest.id] : [])].forEach((id, i) => order.set(id, i));
  const duringRows = [...during.shown.filter(({ kind }) => kind === "cache"), ...sorted(during.shown.filter(({ kind }) => kind !== "cache"), ({ id }) => codeRows.findIndex((row) => all.some((way) => way.from === row.id && way.to === id)))];
  // What a stopped worker was asking for stands beside it, at the very bottom.
  const orphan = (id: string) => all.some((way) => way.to === id && stopped.has(way.from));
  const laterRows = calm(sorted(later.shown, ({ id }) => pull(id, "to", 0))).toSorted((a, b) => Number(orphan(a.id)) - Number(orphan(b.id)));

  /* Where: five columns, as wide as their longest row. */
  const wishOf = ({ name, figure }: Pick, alone: boolean) => Math.ceil(measure(name) + measure(figure)) + (narrow ? 46 : 48) + (alone ? 23 : 0);
  const need = (rows: readonly (Place | Pick | null)[], alone: boolean) => Math.max(0, ...rows.filter((row) => row !== null).map((row) => wishOf("holds" in row ? row : pick(row), alone)));
  /** What the names of each column ask for. */
  const asked = () => [
    narrow ? 0 : need([...callers.shown, callers.rest], true),
    Math.max(need([...coded.shown, coded.rest], false), service ? measure(service.name) + (several ? 86 : measure("a minute") + 62) : measure("Services") + measure("a minute") + 62),
    late ? need([...queued.shown, queued.rest], false) : 0,
    late ? need([...working.shown, working.rest], true) : 0,
    Math.max(need(stores.flatMap(({ shown, rest }) => [...shown, rest]), false), need([...during.shown, during.rest, ...later.shown, later.rest], true)),
  ];
  const columns = () => {
    const [who, code, queue, worker, out] = asked() as [number, number, number, number, number];
    return [narrow ? 0 : clamp(who, 140, 190), clamp(code, narrow ? 150 : Math.max(200, room * 0.17), 240), late ? clamp(queue, narrow ? 170 : 190, 230) : 0, late ? clamp(worker, narrow ? 130 : 168, 270) : 0, clamp(out, narrow ? 170 : Math.max(200, room * 0.16), 250)];
  };
  let widths = columns();
  // Names this long would leave the ribbons no room: who calls gives up its place.
  if (!narrow && room - 2 * EDGE - total(widths) < LEAST) {
    narrow = true;
    widths = columns();
    for (const { id } of map.places) if (places.get(id)!.kind === "caller") rowOf.delete(id);
    all = all.filter(({ from }) => places.get(from)?.kind !== "caller" && from !== "more:caller");
  }
  // Room to spare goes to the names still cut.
  let left = room - 2 * EDGE - total(widths) - LEAST;
  asked().forEach((wish, i) => { const more = clamp(Math.min(wish, 340) - widths[i]!, 0, Math.max(0, left)); widths[i]! += more; left -= more; });
  const W = narrow ? Math.max(room, Math.ceil(total(widths) + 2 * EDGE + (late ? total([...BETWEEN]) : 80))) : room;
  const spare = Math.max(0, W - 2 * EDGE - total(widths));
  const shares = late ? (narrow ? [0, 0.42, 0.26, 0.32] : [0.22, 0.34, 0.2, 0.24]) : narrow ? [0, 1, 0, 0] : [0.25, 0.75, 0, 0];
  const lefts = widths.map((_, i) => Math.round(EDGE + total(widths.slice(0, i)) + spare * total(shares.slice(0, i))));

  const bands: Band[] = [];
  const rows = new Map<string, Row>();
  const block = (column: number, y: number, heights: readonly number[], picks: readonly Pick[], about: Pick2) => {
    let top = y + (about.title ? HEAD : 0);
    const placed = picks.map((one, i): Row => {
      const row = { ...one, column, x: lefts[column]!, y: top, w: widths[column]!, h: heights[i]!, cut: wishOf(one, about.title === undefined) > widths[column]! };
      top += heights[i]!;
      rows.set(row.id, row);
      return row;
    });
    bands.push({ id: about.id ?? picks[0]!.id, icon: about.icon, title: about.title, aside: about.aside, closes: about.closes, rows: placed, x: lefts[column]!, y, w: widths[column]! });
    return top;
  };
  type Pick2 = { id?: string; icon: Kind; title?: string; aside?: string; closes?: true };
  const alone = (column: number, y: number, h: number, one: Place | Pick) => block(column, y, [h], ["holds" in one ? one : pick(one)], { icon: "holds" in one ? shapeOf(places.get(one.holds[0]!)!) : shapeOf(one) });

  /* The code. */
  const codePicks = [...codeRows.map(pick), ...(coded.rest ? [coded.rest] : [])];
  const tall = Math.min(52, Math.floor((bottom - EDGE - HEAD - (late ? 90 : 0)) / Math.max(1, codePicks.length)));
  if (codePicks.length) block(1, EDGE, codePicks.map(() => tall), codePicks, { id: "code", icon: "service", title: service ? service.name : "Services", aside: service && several ? undefined : "a minute", ...(service && several && { closes: true as const }) });
  /* What it puts off. */
  if (late) block(2, low, [...queueRows, ...(queued.rest ? [queued.rest] : [])].map(() => ROW), [...queueRows.map(pick), ...(queued.rest ? [queued.rest] : [])], { id: "queues", icon: "queue", title: "Queues", aside: "waiting" });
  /* What it leans on. Each as tall as what enters it, while there is room. */
  const heavy = (id: string, side: "from" | "to") => { const mine = all.filter((way) => way[side] === id); return { sum: total(mine.map(({ calls }) => Math.sqrt(calls / minutes))), many: mine.length }; };
  const wanted = (id: string, least: number) => { const { sum, many } = heavy(id, "to"); return Math.max(least, 1.55 * sum + many * AIR + 10); };
  const singles = [...duringRows.map(pick), ...(during.rest ? [during.rest] : [])];
  const piles = stores.map(({ store, shown, rest }) => ({ store, picks: [...shown.map(pick), ...(rest ? [rest] : [])] }));
  const lines = [...piles.flatMap(({ picks }) => picks.map(({ id }) => ({ id, least: 36 }))), ...singles.map(({ id }) => ({ id, least: ROW }))];
  const free = above - piles.length * HEAD - (piles.length + singles.length - 1) * GAP - total(lines.map(({ least }) => least));
  const more = total(lines.map(({ id, least }) => wanted(id, least) - least));
  const share = more ? clamp(free / more, 0, 1) : 0;
  const high = new Map(lines.map(({ id, least }) => [id, Math.max(28, Math.floor(least + (wanted(id, least) - least) * share + Math.min(0, free) / lines.length))]));
  let y = EDGE;
  for (const { store, picks } of piles) {
    y = block(4, y, picks.map(({ id }) => high.get(id)!), picks, { id: store.id, icon: "database", title: store.name, aside: perMinute(rate(store)) }) + GAP;
    rowOf.set(store.id, store.id);
  }
  for (const one of singles) y = alone(4, y, high.get(one.id)!, one) + GAP;

  /* How thick: against the busiest of who calls, of what happens during the request, or of what happens after it, so the
     browsers do not vanish beside the statements. Ribbons may lie over each other near a row, up to a point: then all of
     that part gets thinner. */
  const codeIds = new Set(codePicks.map(({ id }) => id));
  const queueIds = new Set([...queueRows.map(({ id }) => id), "more:queue"]);
  const callerIds = new Set([...callers.shown.map(({ id }) => id), "more:caller"]);
  const kindOf = ({ from, to }: Way) => (callerIds.has(from) ? "calls" : codeIds.has(from) && !queueIds.has(to) ? "during" : "after");
  const most = new Map<string, number>();
  for (const way of all) most.set(kindOf(way), Math.max(most.get(kindOf(way)) ?? 0, way.calls));
  const full = (way: Way) => LEAN + (WIDE - LEAN) * (way.calls / (most.get(kindOf(way)) || 1)) ** 0.45;
  const thin = new Map<string, number>();
  for (const row of rows.values()) for (const side of ["from", "to"] as const) {
    const mine = all.filter((way) => way[side] === row.id);
    const room = (row.h - 4) * (row.holds.length > 1 || places.get(row.id)?.kind === "cache" ? 2.6 : 1.6);
    for (const kind of new Set(mine.map(kindOf))) thin.set(kind, Math.min(thin.get(kind) ?? 1, room / total(mine.map(full))));
  }
  const thick = (way: Way) => clamp(full(way) * (thin.get(kindOf(way)) ?? 1), THIN, Math.min(rows.get(way.from)?.h ?? WIDE, rows.get(way.to)?.h ?? WIDE) - 6);
  const stack = (id: string, side: "from" | "to") => { const mine = all.filter((way) => way[side] === id); return total(mine.map((way) => thick(way) + AIR)); };

  /* Who does it later, beside its queues; a silent one beside what it holds. */
  if (late) {
    const picks = [...workerRows, ...(working.rest ? [working.rest] : [])];
    const quiet = picks.filter((one) => stopped.has(one.id)).length;
    const space = Math.floor((deep - HEAD - quiet * ROW - (picks.length - 1) * 6) / Math.max(1, picks.length - quiet));
    let top = low + HEAD;
    for (const one of picks) {
      const h = stopped.has(one.id) ? ROW : Math.max(ROW, space);
      // As tall as what enters it, in the middle of the queues it takes from.
      const own = stopped.has(one.id) ? ROW : clamp(Math.max(stack(one.id, "to"), stack(one.id, "from")) + 16, Math.min(ROW + 20, h), h);
      alone(3, Math.round(top + (h - own) / 2), own, one);
      top += h + 6;
    }
    /* What only they ask for, from the bottom up. */
    const ends = [...laterRows, ...(later.rest ? [later.rest] : [])];
    const gap = Math.min(GAP + 6, ends.length > 1 ? (deep - HEAD - ends.length * ROW) / (ends.length - 1) : GAP);
    ends.toReversed().forEach((one, i) => alone(4, Math.round(bottom - (i + 1) * ROW - i * gap), ROW, one));
  }
  /* Who calls, each beside what it calls. Schedules go straight to the queues, from below. */
  if (!narrow) {
    const picks = [...callers.shown, ...(callers.rest ? [callers.rest] : [])].map((one) => {
      const mine = all.filter(({ from }) => from === one.id);
      const h = clamp(Math.ceil(stack(one.id, "from")) + 24, ROW, 260);
      const weight = total(mine.map(({ calls }) => Math.sqrt(calls))) || 1;
      const middle = mine.reduce((sum, { to, calls }) => sum + (rows.get(to)!.y + rows.get(to)!.h / 2) * Math.sqrt(calls), 0) / weight;
      const below = one.id === "caller:schedules";
      return { one, h, y: below ? bottom - ROW - h : clamp(middle - h / 2, EDGE + HEAD, bottom - h) };
    }).filter(({ one }) => all.some(({ from }) => from === one.id)).toSorted((a, b) => a.y - b.y);
    for (let i = 1; i < picks.length; i++) picks[i]!.y = Math.max(picks[i]!.y, picks[i - 1]!.y + picks[i - 1]!.h + GAP);
    for (let i = picks.length - 1, most = bottom; i >= 0; i--) { picks[i]!.y = Math.min(picks[i]!.y, most - picks[i]!.h); most = picks[i]!.y - GAP; }
    for (const { one, h, y: top } of picks) alone(0, Math.round(top), h, one);
  }

  /* A small system stands in the middle of its sheet, not in a corner of it. */
  const down = late ? Math.round((window - H) / 2.4) : Math.max(0, Math.round((window - EDGE - Math.max(...[...rows.values()].map((row) => row.y + row.h))) / 2.4));
  for (const row of rows.values()) row.y += down;
  for (const band of bands) band.y += down;

  /* The ribbons, on each edge in the order of their other end. */
  const ribbons = all.filter(({ from, to }) => rows.has(from) && rows.has(to)).map((way): Ribbon => {
    const { from, to, calls, failed } = way;
    const [a, b] = [rows.get(from)!, rows.get(to)!];
    const queue = places.get(from)?.kind === "queue" ? places.get(from)! : null;
    const dead = stopped.has(from);
    const waits = queue?.trouble ? (queue.waiting ?? 0) : 0;
    const failing = calls ? failed / calls : 0;
    return { id: `${from}>${to}`, from, to, rate: calls / minutes, failed: failing, bad: waits > 0 || dead || failing > 0.4, waits, dead, w: waits ? Math.min(STUCK, Math.min(a.h, b.h) - 6) : dead ? Math.max(8, thick(way)) : thick(way), x0: a.x + a.w, y0: 0, x1: b.x, y1: 0 };
  });
  for (const row of rows.values()) {
    for (const [mine, other, end] of [["from", "to", "y0"], ["to", "from", "y1"]] as const) {
      const edge = ribbons.filter((one) => one[mine] === row.id).toSorted((p, q) => rows.get(p[other])!.y - rows.get(q[other])!.y);
      const sum = total(edge.map(({ w }) => w + AIR)) - AIR;
      // More than the edge holds: they lie over each other rather than leave the row.
      const tight = Math.min(1, (row.h - 4) / Math.max(1, sum));
      let top = row.y + row.h / 2 - (sum * tight) / 2;
      for (const one of edge) { one[end] = top + (one.w * tight) / 2; top += (one.w + AIR) * tight; }
    }
  }
  /* What a low row asks during the request rises before the queues, and passes over them. */
  if (late) {
    const [near, gap] = [lefts[2]!, lefts[2]! - lefts[1]! - widths[1]!];
    const rising = ribbons.filter(({ from, to, y0, w }) => rows.get(from)!.column === 1 && rows.get(to)!.column === 4 && y0 + w / 2 > low + down - 8).toSorted((a, b) => a.y0 - b.y0);
    let lane = low + down - 8;
    if (gap >= 36) for (const one of rising.toReversed()) { one.via = { x: near - 4, y: Math.min(one.y0, lane - one.w / 2) }; lane -= one.w * 0.6 + AIR; }
  }
  const through = new Map([...asks].map(([queue, to]) => [rowOf.get(queue) ?? queue, new Set([...to].map((id) => rowOf.get(id) ?? id))]));
  // Several queues in one row ask for all that each of them asks.
  if (queued.rest) through.set(queued.rest.id, new Set(queued.rest.holds.flatMap((id) => [...(asks.get(id) ?? [])]).map((id) => rowOf.get(id) ?? id)));
  return { bands, rows, ribbons, rowOf, after, through, height: window, width: W };
}

/** Everything before and after a row, as far as it goes. After a worker, only what the queue asked for. */
export function pathOf({ rows, ribbons, through, after }: Pick<Sheet, "rows" | "ribbons" | "through" | "after">, id: string): Set<string> {
  const lit = new Set([id]);
  const isQueue = (one: string) => rows.get(one)?.column === 2;
  const isWorker = (one: string) => rows.get(one)?.column === 3;
  const asked = (queue: string, to: string) => through.get(queue)?.has(to) ?? true;
  const down = (from: string, queues: readonly string[]) => {
    for (const one of ribbons) {
      if (one.from !== from || lit.has(one.id) || (isWorker(from) && queues.length && !queues.some((queue) => asked(queue, one.to)))) continue;
      lit.add(one.id).add(one.to);
      down(one.to, isQueue(one.to) ? [one.to] : queues);
    }
  };
  const up = (to: string, wanted: string | null) => {
    for (const { from } of after.filter((one) => one.to === to && !lit.has(one.from))) { lit.add(from); up(from, null); }
    for (const one of ribbons) {
      if (one.to !== to || lit.has(one.id) || (isWorker(to) && wanted && !asked(one.from, wanted))) continue;
      lit.add(one.id).add(one.from);
      up(one.from, isWorker(one.from) && !wanted ? to : wanted);
    }
  };
  down(id, isQueue(id) ? [id] : []);
  up(id, null);
  return lit;
}
