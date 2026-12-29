import type { Place, TrafficMap } from "@server/api/map.ts";
import type { Kind } from "../kit/index.ts";
import * as say from "@web/lib/say.ts";
import { p95Of, partsOf, shapeOf, total } from "./words.ts";

/**
 * What stands on the map before it has a place: one block for each thing, and one street for each service with what only it uses.
 * Those that work on the queues of several services have a street of their own.
 */
export interface Row { id: string; name: string; figure: string; unit?: string; bad: boolean; /** How many wait there, one square each. */ waits?: number }
interface Fact { label: string; value: string; unit?: string; /** Wrong now, or late. */ tone?: "bad" | "warn" }
export interface Block {
  id: string;
  icon: Kind;
  name: string;
  figure: string;
  unit?: string;
  bad: boolean;
  /** Its traffic over the period. */
  course?: readonly number[];
  facts: readonly Fact[];
  /** One square for each place at work, or each machine: taken of all. */
  slots?: { taken: number; all: number };
  rows: readonly Row[];
  /** Its rows are names of the code. */
  code: boolean;
  /** The last line: those that have no line. */
  more?: { name: string; figure: string };
  /** The places it stands for, itself first. */
  holds: readonly string[];
}
export interface Street {
  id: string;
  service?: Block;
  queues?: Block;
  workers: Block[];
  leans: Block[];
}
/** What passes from one block to another. `row`: the line it leaves from, when it is that line that is in trouble. */
export interface Tie { from: string; to: string; rate: number; failed: number; tone: "blue" | "bad" | "silent"; row?: string }
/** What many streets use, or who calls many: one column along all of them, with a part for each street that has to do with it. */
export interface Column { block: Block; parts: ReadonlyMap<string, Part> }
interface Part { /** The service whose street it is. */ name: string; figure: string; bad: boolean; /** The busiest tables. */ rows: readonly Row[] }
/** `callers` and the leans of a street are blocks. From three services on, what is used by several is in `shared` and who calls them in `called`. */
export interface City { callers: Block[]; called: Column[]; streets: Street[]; shared: Column[]; ties: Tie[]; blockOf: ReadonlyMap<string, string>; blocks: ReadonlyMap<string, Block> }

/** So many lines in a block, with the one that says how many more there are. Fewer where many stand together. */
const [LINES, HOUSE] = [4, 2];
/** A queue block is what one looks into: it has one more. */
const QUEUES = 5;
/** So many callers, and so many providers one under the other. */
const FEW = 4;
/** So many things that several streets use, side by side. */
const SHARED = 6;
/** From here a tie is in trouble by itself. */
const FAILING = 0.4;

const byTraffic = (rate: (place: Place) => number) => (a: Place, b: Place) => Number(Boolean(b.trouble)) - Number(Boolean(a.trouble)) || rate(b) - rate(a) || a.name.localeCompare(b.name);
/** A rate that wavers does not make two streets change places. */
const step = (rate: number) => Math.round(Math.log2(rate + 0.01));

export function cityOf(map: TrafficMap, open: ReadonlySet<string> = new Set()): City {
  const places = new Map(map.places.map((place) => [place.id, place]));
  const rate = (place: Place) => total(place.calls) / map.minutes;
  const inside = Map.groupBy(map.places.filter(({ in: up }) => up), ({ in: up }) => up!);
  const answers = map.places.filter(({ kind, id }) => kind === "service" && inside.get(id)?.some((one) => one.kind === "module"));
  const answering = new Set(answers.map(({ id }) => id));
  /** The block a place belongs to: its service, its database, or itself. */
  const seat = (id: string) => { const place = places.get(id); return place && (place.kind === "module" || place.kind === "table") ? place.in! : id; };

  /* Which queues and which workers go together, and whose they are. */
  const queues = map.places.filter(({ kind }) => kind === "queue");
  const workers = map.places.filter(({ kind }) => kind === "worker");
  const stopped = new Set(workers.filter(({ trouble }) => trouble).map(({ id }) => id));
  // A worker that stopped is drawn with what it holds, not with all it once did.
  const held = new Map(queues.filter(({ trouble }) => trouble?.by && stopped.has(trouble.by)).map((queue) => [queue.id, queue.trouble!.by!]));
  const team = new Map<string, string>([...queues, ...workers].map(({ id }) => [id, id]));
  const head = (id: string): string => { const up = team.get(id)!; return up === id ? id : head(up); };
  const makers = new Map<string, Set<string>>();
  for (const { from, to } of map.ribbons) {
    const [a, b] = [places.get(from), places.get(to)];
    if (a?.kind === "queue" && b?.kind === "worker") team.set(head(from), head(to));
    if (a && b?.kind === "queue" && a.kind !== "queue" && a.kind !== "caller") makers.set(to, (makers.get(to) ?? new Set()).add(seat(from)));
  }
  for (const [queue, by] of held) team.set(head(queue), head(by));
  // A job that puts more work in a queue does it for whoever queued the first one.
  for (const { from, to } of map.ribbons) if (places.get(from)?.kind === "queue" && places.get(to)?.kind === "queue") team.set(head(from), head(to));
  const teams = Map.groupBy([...queues, ...workers], ({ id }) => head(id));
  const many = answers.length > 2;
  const ownerOf = (those: readonly Place[]) => { const all = new Set(those.flatMap(({ id }) => [...(makers.get(id) ?? [])])); return many && all.size === 1 && answering.has([...all][0]!) ? [...all][0]! : null; };

  /* What goes between the blocks. */
  const links = new Map<string, { from: string; to: string; calls: number; failed: number }>();
  const add = (from: string, to: string, calls: number, failed: number) => {
    if (from === to) return;
    const known = links.get(`${from}>${to}`) ?? { from, to, calls: 0, failed: 0 };
    links.set(`${from}>${to}`, { from, to, calls: known.calls + calls, failed: known.failed + failed });
  };
  for (const { from, to, calls, failed } of map.ribbons) {
    if (!places.has(from) || !places.has(to)) continue;
    if (stopped.has(to) && held.get(from) !== to) continue;
    if (held.has(from) && places.get(to)!.kind === "worker" && held.get(from) !== to) continue;
    if (stopped.has(from) && !(places.get(to)!.kind === "provider" && map.through.some((one) => held.get(one.queue) === from && one.to === to))) continue;
    add(seat(from), seat(to), calls, failed);
  }
  for (const [queue, by] of held) add(queue, by, 0, 0);

  /* The streets. */
  const streets = new Map<string, Street>(answers.toSorted((a, b) => step(rate(b)) - step(rate(a)) || a.name.localeCompare(b.name)).map(({ id }) => [id, { id, workers: [], leans: [] }]));
  const streetOf = new Map<string, string>(answers.map(({ id }) => [id, id]));
  const teamsOf = new Map<string, Place[]>();
  for (const those of [...teams.values()].toSorted((a, b) => total(b.map(rate)) - total(a.map(rate)) || a[0]!.id.localeCompare(b[0]!.id))) {
    // The queues of several teams that nobody else shares are one block in the street of their service. What is left stands together.
    const id = ownerOf(those) ?? "jobs";
    if (!streets.has(id)) streets.set(id, { id, workers: [], leans: [] });
    teamsOf.set(id, [...(teamsOf.get(id) ?? []), ...those]);
    for (const one of those) streetOf.set(one.id, id);
  }

  const blocks = new Map<string, Block>();
  const blockOf = new Map<string, string>();
  const put = (block: Block) => { blocks.set(block.id, block); for (const id of block.holds) blockOf.set(id, block.id); return block; };
  const wrong = (place: Place): Pick<Block, "figure" | "unit" | "bad"> => {
    const { trouble } = place;
    if (trouble?.says === "Silent") return { figure: "Silent", bad: true };
    if (trouble?.share !== undefined) return { figure: say.share(trouble.share), unit: trouble.says === "Refuses" ? "refused" : "failed", bad: true };
    return { figure: say.rate(rate(place)), bad: false };
  };
  const rowOf = (place: Place): Row => (place.kind === "queue" ? { id: place.id, name: place.name, figure: say.count(place.waiting ?? 0), waits: place.waiting ?? 0, bad: Boolean(place.trouble) } : { id: place.id, name: place.name, ...wrong(place) });
  /** Those in trouble and the busiest have a line, the others are counted. A press on that line gives them all one. */
  const linesOf = (id: string, all: readonly Place[], most: number, weight = rate): Pick<Block, "rows" | "more"> => {
    const sorted = all.toSorted(byTraffic(weight));
    const bad = sorted.filter(({ trouble }) => trouble).length;
    const shown = open.has(id) || all.length <= most ? all.length : Math.max(most - 1, bad);
    const left = sorted.slice(shown);
    return { rows: sorted.slice(0, shown).map(rowOf), ...(left.length && { more: { name: `${left.length} more`, figure: left[0]!.kind === "queue" ? say.count(left.reduce((sum, { waiting = 0 }) => sum + waiting, 0)) : say.rate(total(left.map(rate))) } }) };
  };
  const p95 = (place: Place): Fact => ({ label: "p95", ...p95Of(place.p95) });

  const plain = (place: Place): Block => ({ id: place.id, icon: shapeOf(place), name: place.name, ...wrong(place), facts: [], rows: [], code: false, holds: [place.id] });
  /** Of many, one that is in trouble says how slow it is and since when. */
  const hostBlock = (place: Place): Block => ({ ...plain(place), facts: many && place.trouble ? [p95(place), { label: "Since", value: say.at(place.trouble.at, "short", map.times.at(-1)) }] : [] });
  const serviceBlock = (place: Place): Block => {
    const modules = inside.get(place.id)!.filter(({ kind }) => kind === "module");
    const failed = total(place.failed) / Math.max(1, total(place.calls));
    return {
      ...plain(place), course: place.calls, holds: [place.id, ...modules.map(({ id }) => id)], ...linesOf(place.id, modules, many ? HOUSE : LINES),
      facts: [p95(place), { label: "Failed", value: say.share(failed).replace("%", ""), unit: "%", tone: failed > 0.01 ? "bad" : undefined }, ...(place.machines ? [{ label: "Machines", value: say.count(place.machines) }] : [])],
    };
  };
  const storeBlock = (place: Place): Block => {
    const tables = (inside.get(place.id) ?? []).filter(({ kind }) => kind === "table");
    if (!tables.length) return plain(place);
    const [, used, all] = /^(\d+) of (\d+)/.exec(place.fact ?? "") ?? [];
    return { ...plain(place), code: true, holds: [place.id, ...tables.map(({ id }) => id)], ...linesOf(place.id, tables, LINES), facts: [p95(place), ...(used ? [{ label: "Connections", value: used, unit: `of ${all}` }] : [])] };
  };
  const workerBlock = (place: Place): Block => {
    const { trouble, processes = [] } = place;
    const all = processes.reduce((sum, { slots = 0 }) => sum + slots, 0);
    const taken = processes.reduce((sum, { running = 0 }) => sum + running, 0);
    return { ...plain(place), slots: all ? { taken: trouble ? 0 : taken, all } : undefined, facts: trouble ? [{ label: "Last seen", value: say.clock(trouble.at) }] : all ? [{ label: "Running", value: say.count(taken), unit: `of ${say.count(all)}` }] : [] };
  };
  /** Those that wait, or, when they are more, those that try again later. */
  const jamOf = (those: readonly Place[]) => {
    const [waiting, putOff] = [false, true].map((is) => total(those.filter((queue) => Boolean(queue.putOff) === is).map((queue) => queue.waiting ?? 0))) as [number, number];
    return waiting >= putOff ? { figure: say.count(waiting), unit: "waiting" } : { figure: say.count(putOff), unit: "put off" };
  };
  const queuesBlock = (id: string, those: readonly Place[], all: readonly Place[], hands: readonly Place[]): Block => {
    const one = those[0]!;
    const tone: Fact["tone"] = one.trouble && "bad";
    if (those.length > 1) return { id: `queues:${id}`, icon: "queue", name: "Queues", ...jamOf(those), bad: false, facts: [], code: true, holds: [`queues:${id}`, ...those.map((queue) => queue.id)], ...linesOf(`queues:${id}`, those, QUEUES, (queue) => (queue.waiting ?? 0) + rate(queue)) };
    // One queue and those that do nothing else are one block. More of them have their own, and nobody at all is said.
    const worker = hands[0] && workerBlock({ ...hands[0], processes: hands.flatMap(({ processes = [] }) => processes) });
    const by: readonly Fact[] = worker?.facts ?? (all.length ? [] : [{ label: "Worked on by", value: "Nobody", tone: tone ?? "warn" }]);
    const [called = one.name] = one.name.split(".").slice(-1);
    return { ...plain(one), name: `${called[0]!.toUpperCase()}${called.slice(1)}`, code: true, rows: [rowOf(one)], ...jamOf(those), bad: Boolean(one.trouble), slots: worker?.slots, facts: [...by, ...(one.oldest ? [{ label: "Oldest", ...partsOf(Math.max(60_000, one.oldest)), tone }] : [])], holds: [one.id, ...hands.map(({ id }) => id)] };
  };
  const foldedOf = (id: string, icon: Kind, all: readonly Place[], most: number): Block[] => {
    const sorted = all.toSorted(byTraffic(rate));
    const shown = open.has(id) || all.length <= most ? all.length : Math.max(most - 1, sorted.filter(({ trouble }) => trouble).length);
    const left = sorted.slice(shown);
    // A trouble that comes or goes moves nothing: they stand by what passes.
    return [...sorted.slice(0, shown).toSorted((a, b) => step(rate(b)) - step(rate(a)) || a.name.localeCompare(b.name)).map(hostBlock), ...(left.length ? [{ id, icon, name: `${left.length} more`, figure: say.rate(total(left.map(rate))), bad: false, facts: [], rows: [], code: false, holds: left.map((one) => one.id) }] : [])];
  };

  for (const { id } of answers) streets.get(id)!.service = put(serviceBlock(places.get(id)!));
  for (const [id, those] of teamsOf) {
    const street = streets.get(id)!;
    const [waits, hands] = [those.filter(({ kind }) => kind === "queue"), those.filter(({ kind }) => kind === "worker")];
    const own = waits.length === 1 && hands.length > 0 && hands.length <= 4;
    if (waits.length) street.queues = put(queuesBlock(id, waits, hands, own ? hands : []));
    if (!own) street.workers = hands.toSorted((a, b) => Number(stopped.has(a.id)) - Number(stopped.has(b.id)) || rate(b) - rate(a) || a.name.localeCompare(b.name)).map((one) => put(workerBlock(one)));
  }

  /* What they lean on stands in the street that asks it most. */
  const asks = new Map<string, Map<string, number>>();
  for (const { from, to, calls } of links.values()) { const street = streetOf.get(from); if (street && !streetOf.has(to)) { const by = asks.get(to) ?? new Map<string, number>(); asks.set(to, by.set(street, (by.get(street) ?? 0) + calls + 0.001)); } }
  /** What goes between each of them and each street. The links are read once for all: there are thousands. */
  const betweenOf = (all: readonly Block[]) => {
    const between = new Map(all.map(({ id }) => [id, new Map<string, TrafficMap["ribbons"]>()]));
    for (const ribbon of map.ribbons)
      for (const [mine, other] of [[ribbon.to, ribbon.from], [ribbon.from, ribbon.to]] as const) {
        const [parts, street] = [between.get(blockOf.get(mine) ?? ""), streetOf.get(seat(other))];
        if (!parts || !street) continue;
        const own = parts.get(street);
        if (own) own.push(ribbon); else parts.set(street, [ribbon]);
      }
    return between;
  };
  /** What each street asks of one of them, with the tables it asks for. */
  const columnsOf = (all: readonly Block[]): Column[] => { const between = betweenOf(all); return all.map((block) => columnOf(block, between.get(block.id)!)); };
  const columnOf = (block: Block, between: ReadonlyMap<string, TrafficMap["ribbons"]>): Column => {
    const parts = new Map<string, Part>();
    for (const [id] of streets) {
      const own = between.get(id);
      if (!own) continue;
      const calls = own.reduce((sum, one) => sum + one.calls, 0);
      const failed = own.reduce((sum, one) => sum + one.failed, 0) / Math.max(1, calls);
      const tables = Map.groupBy(own.filter(({ to }) => places.get(to)?.kind === "table"), ({ to }) => to);
      const rows = [...tables].map(([to, those]) => ({ to, rate: those.reduce((sum, one) => sum + one.calls, 0) / map.minutes })).toSorted((a, b) => b.rate - a.rate).slice(0, FEW - 1);
      const bad = block.bad && failed >= FAILING / 4;
      parts.set(id, { name: places.get(id)?.name ?? "Jobs", figure: bad ? say.share(failed) : say.rate(calls / map.minutes), bad, rows: rows.map((row): Row => ({ id: row.to, name: places.get(row.to)!.name, figure: say.rate(row.rate), bad: false })) });
    }
    return { block, parts };
  };
  const common = many ? [...asks].filter(([, by]) => by.size > 1).map(([id]) => places.get(id)!).toSorted((a, b) => Number(b.kind === "database") - Number(a.kind === "database") || asks.get(b.id)!.size - asks.get(a.id)!.size || rate(b) - rate(a) || a.name.localeCompare(b.name)) : [];
  // Stores come first: they are what everything needs. What is in trouble is never folded.
  const isWhole = open.has("more:shared") || common.length <= SHARED;
  const front = common.filter((one, i) => i < SHARED - 1 || one.trouble || isWhole);
  const behind = common.filter((one) => !front.includes(one));
  const shared = columnsOf([...front.map((one) => (one.kind === "database" ? { ...storeBlock(one), rows: [], more: undefined } : plain(one))), ...(behind.length ? [{ id: "more:shared", icon: "provider" as const, name: `${behind.length} more`, figure: say.rate(total(behind.map(rate))), bad: false, facts: [], rows: [], code: false, holds: behind.map(({ id }) => id) }] : [])].map(put));
  for (const { id } of common) asks.delete(id);
  const leansOf = Map.groupBy([...asks], ([, by]) => [...by].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]![0]);
  for (const [id, leans] of leansOf) {
    const those = leans.map(([one]) => places.get(one)!);
    const [stores, hosts] = [those.filter(({ kind }) => kind === "database"), those.filter(({ kind }) => kind !== "database" && kind !== "cache")];
    streets.get(id)!.leans = [...foldedOf(`more:${id}`, "provider", hosts, id === "jobs" ? FEW + 1 : FEW - 1), ...those.filter(({ kind }) => kind === "cache").map(plain), ...stores.map(storeBlock)].map(put);
  }

  /* Who calls: people, keys, clocks, and the services that only ask. */
  const callers = map.places.filter(({ id, kind }) => kind === "caller" || (kind === "service" && !answering.has(id) && !blockOf.has(id)));
  const clocks = callers.filter(({ id }) => id === "caller:schedules");
  const outside = [...foldedOf("more:callers", "provider", callers.filter((one) => !clocks.includes(one) && [...links.values()].some(({ from }) => from === one.id)), FEW), ...clocks.map(plain)].map(put);

  /* The ties between what is drawn. */
  const ties = new Map<string, Tie>();
  for (const { from, to, calls, failed } of links.values()) {
    const [a, b] = [blockOf.get(from), blockOf.get(to)];
    if (!a || !b || a === b) continue;
    const [source, target] = [places.get(from)!, places.get(to)!];
    const blocked = source.kind === "queue" && source.trouble && (source.trouble.by === to || (target.kind === "worker" && !stopped.has(to) && failed / Math.max(1, calls) > 0.05));
    const refused = target.trouble !== undefined && target.kind === "provider" && failed / Math.max(1, calls) >= Math.min(FAILING, target.trouble.share ?? 1) / 2;
    const tone = stopped.has(from) ? "silent" : blocked || refused ? "bad" : "blue";
    const row = tone === "bad" && blocked ? from : undefined;
    const key = `${a}>${b}${row ? ` ${row}` : tone === "blue" ? "" : ` ${tone}`}`;
    const known = ties.get(key) ?? { from: a, to: b, rate: 0, failed: 0, tone, row };
    ties.set(key, { ...known, rate: known.rate + calls / map.minutes, failed: known.failed + failed / map.minutes });
  }
  return { callers: many ? [] : outside, called: many ? columnsOf(outside) : [], streets: [...streets.values()], shared, ties: [...ties.values()], blockOf, blocks };
}
