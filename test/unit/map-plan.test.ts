import { describe, expect, test } from "bun:test";
import type { TrafficMap } from "../../server/api/map.ts";
import { cityOf } from "../../web/src/map/city.ts";
import { type Box, planOf, tallOf } from "../../web/src/map/plan.ts";
import { lasts, titleOf } from "../../web/src/map/words.ts";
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
        const wrong = plan.wires.flatMap((one) => [one, ...(one.own ? [{ ...one, points: one.own }] : [])]).flatMap(({ id, from, to, points }) => {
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
          if (!ends(from, points[0]!) || !ends(to, points.at(-1)!)) said.push(`${id} ends beside a block`);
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
  expect(city.streets.find(({ id }) => id === "service:catalogue-api")).toMatchObject({ workers: [], queues: { name: "catalogue-api.sync", facts: [{ label: "Running", value: "3", unit: "of 4" }, { label: "Oldest" }] } });
  // All the callers of a row come along one road.
  const roads = plan.wires.filter(({ from }) => from === "called");
  const rows = new Set(roads.map(({ to }) => plan.boxes.get(to)!.y)).size;
  expect(new Set(roads.map(({ points }) => points[0]![1])).size).toBe(rows);
  // And all of a row goes to what they share by one, that comes in once. Only what goes wrong has its own.
  const shared = plan.wires.filter(({ to, tone }) => to === "shared" && tone === "blue");
  expect(new Set(shared.map(({ points }) => points.at(-1)!.join())).size).toBeLessThanOrEqual(rows + 1);
  expect(shared.every(({ own }) => own)).toBeTrue();
});

test("a city is no higher than twice its width, whatever its size", () => {
  for (const many of [3, 10, 40, 120, 200]) { const { plan } = planned(manyMap(many)); expect(plan.height).toBeLessThanOrEqual(plan.width * 2); }
});

test("a block is as tall as what it says", () => {
  const { blocks } = cityOf(shopMap());
  expect(tallOf(blocks.get("service:shop-api")!)).toBe(42 + 52 + 54 + 4 * 32);
  expect(blocks.get("service:shop-api")!.rows.map(({ name }) => name)).toEqual(["Checkout", "Cart", "Catalogue"]);
  expect(cityOf(shopMap(), new Set(["service:shop-api"])).blocks.get("service:shop-api")!.rows).toHaveLength(17);
});

test("figures and names are said as people say them", () => {
  expect([5_000, 125_000, 12_060_000].map((ms) => lasts(0, ms))).toEqual(["1 min", "2 min", "3 h 21 min"]);
  expect(["order:order_7781", "POST /v1/orders/:id"].map(titleOf)).toEqual(["Order 7781", "POST /v1/orders/:id"]);
});
