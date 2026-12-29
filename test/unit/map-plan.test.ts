import { describe, expect, test } from "bun:test";
import type { Place, TrafficMap } from "../../server/api/map.ts";
import { cityOf } from "../../web/src/map/city.ts";
import { type Box, planOf, tallOf } from "../../web/src/map/plan.ts";
import { lasts, p95Of, titleOf } from "../../web/src/map/words.ts";
import { bigMap } from "../support/big-map.ts";
import { manyMap } from "../support/many-map.ts";
import { shopMap } from "../support/shop-map.ts";

const none: TrafficMap = { times: [0], step: 60_000, minutes: 1, places: [], ribbons: [], through: [], routes: [] };
const MAPS = { nothing: none, "the demo shop": shopMap(), "one service": bigMap({ services: 1, modules: 48 }), "two services": bigMap({ services: 2, queues: 3, workers: 2, providers: 3, tables: 4 }), "no jobs": bigMap({ services: 3, queues: 0, workers: 0, providers: 2, tables: 4 }), "ten services": manyMap(10), "forty services": manyMap(40), "two hundred services": manyMap(200), "forty services that share everything": bigMap() };
const over = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const planned = (map: TrafficMap) => { const city = cityOf(map); return { city, plan: planOf(city) }; };

describe("the plan of", () => {
  for (const [name, map] of Object.entries(MAPS))
    describe(name, () => {
      const { city, plan } = planned(map);
      const boxes = [...plan.boxes];
      test("no block stands on another, nor outside", () => {
        expect(boxes.flatMap(([a, one], i) => boxes.slice(i + 1).filter(([, other]) => over(one, other)).map(([b]) => `${a} on ${b}`))).toEqual([]);
        expect(boxes.filter(([, { x, y, w, h }]) => x < 0 || y < 0 || x + w > plan.width || y + h > plan.height).map(([id]) => id)).toEqual([]);
      });
      test("every wire goes along or down, ends on its two blocks, and crosses none", () => {
        const wrong = plan.wires.flatMap((one) => [one, ...(one.own ? [{ ...one, points: one.own, isDrop: false }] : [])]).flatMap(({ id, from, to, points, isDrop = false }) => {
          const said: string[] = [];
          if (points.length < 2) said.push(`${id} has no road`);
          for (const [i, [x, y]] of points.slice(1).entries()) {
            const [px, py] = points[i]!;
            if (x !== px && y !== py) said.push(`${id} is askew`);
            const [box, thin] = [{ x: Math.min(x, px), y: Math.min(y, py), w: Math.abs(x - px), h: Math.abs(y - py) }, 0.5];
            for (const [block, one] of boxes) if (over({ x: box.x + thin, y: box.y + (box.h ? thin : 0), w: Math.max(0, box.w - 2 * thin), h: Math.max(0, box.h - 2 * thin) }, { x: one.x, y: one.y + 0.01, w: one.w, h: one.h - 0.02 })) said.push(`${id} crosses ${block} at ${points[i]} ${points[i + 1]}`);
          }
          const touches = (box: Box | undefined, [x, y]: readonly [number, number]) => box !== undefined && x >= box.x - 1 && x <= box.x + box.w + 1 && y >= box.y - 1 && y <= box.y + box.h + 1;
          const ends = (block: string, point: readonly [number, number]) => (block === "called" ? plan.called.some(({ box }) => touches(box, point)) : block === "shared" ? plan.shared.some(({ box }) => touches(box, point)) : touches(plan.boxes.get(block), point));
          // One that drops into a road, and the road itself, touch a block at one end.
          const [begins, stops] = [from === "road" || (isDrop && from === "called") || ends(from, points[0]!), to === "road" || (isDrop && to === "shared") || ends(to, points.at(-1)!)];
          if (!begins || !stops) said.push(`${id} ends beside a block`);
          return said;
        });
        expect(wrong.slice(0, 6)).toEqual([]);
      });
      test("the same city has the same plan", () => expect(planned(structuredClone(map)).plan).toEqual(plan));
      test("what is in trouble has its own line or block", () => {
        const said = new Set([...city.blocks.values()].flatMap((block) => [block.id, ...block.rows.map(({ id }) => id), ...(block.holds.length > 1 && block.bad ? block.holds : [])]));
        const queues = new Set([...city.blocks.values()].filter(({ icon, facts }) => icon === "queue" && facts.length).flatMap(({ holds }) => holds));
        expect(map.places.filter(({ id, trouble, kind }) => trouble && kind !== "table" && !said.has(id) && !queues.has(id) && city.blockOf.has(id)).map(({ id }) => id)).toEqual([]);
      });
    });
});

test("the demo shop is the board", () => {
  const { city, plan } = planned(shopMap());
  const at = (name: string) => { const { x, y, w, h } = plan.boxes.get([...city.blocks.values()].find((block) => block.name === name)!.id)!; return [x, y, w, h]; };
  expect(at("Browsers")).toEqual([48, 48, 168, 42]);
  expect(at("shop-api")).toEqual([280, 48, 330, 276]);
  expect(at("Postgres")).toEqual([920, 256, 240, 224]);
  expect(at("Queues")).toEqual([280, 500, 330, 202]);
  expect(at("worker-1")).toEqual([674, 500, 182, 96]);
  expect(at("worker-2")).toEqual([674, 620, 182, 96]);
  expect([plan.width, plan.height]).toEqual([1208, 764]);
});

test("each service has its street, and what all of them use runs along the streets", () => {
  const { city, plan } = planned(manyMap(40));
  expect(plan.shared.map(({ column }) => column.block.name)).toEqual(["Postgres", "Redis", "Postwing"]);
  // The busiest first, side by side like houses.
  const ys = ["gateway", "catalogue-api", "cart-api"].map((name) => plan.boxes.get(`service:${name}`)!.y);
  expect(new Set(ys).size).toBe(1);
  // One queue and its worker are one block beside their service.
  expect(city.streets.find(({ id }) => id === "service:catalogue-api")).toMatchObject({ workers: [], queues: { name: "Sync", rows: [{ name: "catalogue-api.sync" }], facts: [{ label: "Running", value: "3", unit: "of 4" }, { label: "Oldest" }] } });
  // One road over each row for who calls, and one under it to what all of them use, straight. The blocks only drop into them.
  const [over, under] = [plan.wires.filter(({ to }) => to === "road"), plan.wires.filter(({ from }) => from === "road")];
  expect([over.length, under.length]).toEqual([plan.rows.length - 1, plan.rows.length]);
  expect(under.every(({ points }) => points.length === 2)).toBeTrue();
  expect(plan.wires.filter(({ from, to, tone }) => (from === "called" || to === "shared") && to !== "road" && from !== "road" && tone === "blue").every(({ isDrop, own }) => isDrop && own)).toBeTrue();
  // What it lists there begins at the height of the road.
  const [postgres] = plan.shared;
  expect(postgres!.parts.get("service:gateway")!.y).toBe(under[0]!.points[0]![1] - 12.5);
});

test("a city is no higher than twice its width, whatever its size", () => {
  for (const many of [3, 10, 40, 120, 200]) { const { plan } = planned(manyMap(many)); expect(plan.height).toBeLessThanOrEqual(plan.width * 2); }
});

test("the last line of what is shared gives all of it a column", () => {
  const map = bigMap({ services: 6, providers: 14 });
  const [folded, all] = [cityOf(map), cityOf(map, new Set(["more:shared"]))];
  const names = (city: ReturnType<typeof cityOf>) => city.shared.map(({ block }) => block.name);
  expect(names(folded).at(-1)).toBe("6 more");
  expect(names(all)).toHaveLength(folded.shared.length - 1 + 6);
  expect(names(all).some((name) => name.endsWith(" more"))).toBeFalse();
});

test("each street has its part in what is shared, however many stand in the last row", () => {
  for (const many of [55, 56, 63, 70]) {
    const { plan } = planned(bigMap({ services: many, queues: 0, workers: 0, providers: 2, tables: 4 }));
    const flat = [...plan.shared, ...plan.called].flatMap(({ column, parts }) => [...parts].filter(([, { y, h }]) => h < 25 || y + h > plan.height).map(([street]) => `${column.block.name} ${street}`));
    expect([many, flat]).toEqual([many, []]);
  }
});

/** One service, one queue, and so many workers on it. */
const oneQueue = (workers: number, queue: Partial<Place> = {}): TrafficMap => {
  const of = (id: string, kind: Place["kind"], more: Partial<Place> = {}): Place => ({ id, kind, name: id.split(/[:/]/).at(-1)!, calls: [10], failed: [0], p95: 40, ...more });
  const hands = Array.from({ length: workers }, (_, i) => of(`worker:shop/w${i}`, "worker", { in: "service:shop", processes: [{ name: `w${i}`, last: 0, calls: [10], stopped: false, running: 1, slots: 2 }] }));
  return {
    ...none,
    places: [of("service:shop", "service"), of("module:shop/orders", "module", { in: "service:shop" }), of("queue:mail.send", "queue", { name: "mail.send", waiting: 7, oldest: 600_000, ...queue }), ...hands],
    ribbons: [{ from: "module:shop/orders", to: "queue:mail.send", calls: 10, failed: 0 }, ...hands.map(({ id }) => ({ from: "queue:mail.send", to: id, calls: 10, failed: 0 }))],
  };
};

test("a queue says that nobody works on it, and every worker that does", () => {
  const read = (map: TrafficMap) => { const { city } = planned(map); const [street] = city.streets.filter(({ queues }) => queues); return { facts: street!.queues!.facts.map(({ label, value, tone }) => [label, value, tone]), workers: street!.workers.length, holds: street!.queues!.holds.length }; };
  const oldest = ["Oldest", "10", undefined];
  // Late, until the server says that it is in trouble.
  expect(read(oneQueue(0))).toEqual({ facts: [["Worked on by", "Nobody", "warn"], oldest], workers: 0, holds: 1 });
  expect(read(oneQueue(0, { trouble: { at: 0, says: "Blocked" } })).facts[0]).toEqual(["Worked on by", "Nobody", "bad"]);
  expect(read(oneQueue(4))).toEqual({ facts: [["Running", "4", undefined], oldest], workers: 0, holds: 5 });
  // More than one block can say: each has its own.
  expect(read(oneQueue(6))).toEqual({ facts: [oldest], workers: 6, holds: 1 });
});

test("a link is read a few times, however many services there are", () => {
  const read = (services: number) => {
    let times = 0;
    const map = bigMap({ services });
    const ribbons = map.ribbons.map((one) => ({ ...one, get from() { times++; return one.from; } }));
    cityOf({ ...map, ribbons });
    return times / ribbons.length;
  };
  expect(read(80)).toBeLessThan(read(20) * 1.5);
});

test("a block is as tall as what it says", () => {
  const { blocks } = cityOf(shopMap());
  expect(tallOf(blocks.get("service:shop-api")!)).toBe(42 + 52 + 54 + 4 * 32);
  expect(blocks.get("service:shop-api")!.rows.map(({ name }) => name)).toEqual(["Checkout", "Cart", "Catalogue"]);
  expect(cityOf(shopMap(), new Set(["service:shop-api"])).blocks.get("service:shop-api")!.rows).toHaveLength(17);
});

test("no call has no p95: it is not a time of zero", () => {
  expect([p95Of(0), p95Of(1270)]).toEqual([{ value: "–" }, { value: "1.27", unit: "s" }]);
  const idle = shopMap(); for (const place of idle.places) Object.assign(place, { calls: place.calls.map(() => 0), p95: 0 });
  expect([...cityOf(idle).blocks.values()].flatMap(({ facts }) => facts.filter(({ label }) => label === "p95")).map(({ value, unit }) => [value, unit])).toEqual([["–", undefined], ["–", undefined]]);
});

test("figures and names are said as people say them", () => {
  expect([5_000, 125_000, 12_060_000].map((ms) => lasts(0, ms))).toEqual(["1 min", "2 min", "3 h 21 min"]);
  expect(["order:order_7781", "POST /v1/orders/:id"].map(titleOf)).toEqual(["Order 7781", "POST /v1/orders/:id"]);
});

test("a house of queues says what waits, or what a provider put off when that is more", () => {
  const map = shopMap();
  const said = (id: string, waiting: number) => cityOf({ ...map, places: map.places.map((place) => (place.id === id ? { ...place, waiting, putOff: true as const } : place)) });
  const figures = (city: ReturnType<typeof cityOf>) => JSON.stringify(city).match(/"figure":"[^"]*","unit":"(?:waiting|put off)"/g);
  // 20 others wait, of 136.
  expect(figures(said("queue:receipts.email", 1500))).toEqual(['"figure":"1,500","unit":"put off"']);
  expect(figures(said("queue:receipts.email", 3))).toEqual(['"figure":"20","unit":"waiting"']);
});
