import { describe, expect, test } from "bun:test";
import type { Place, TrafficMap } from "../../server/api/map.ts";
import { flowOf, pathOf, sheetOf, type Band } from "../../web/src/map/flow.ts";
import { chainsOf } from "../../web/src/map/phone.tsx";
import { lasts, titleOf } from "../../web/src/map/words.ts";
import { bigMap } from "../support/big-map.ts";

const TIMES = Array.from({ length: 60 }, (_, i) => i * 60_000);
const place = (id: string, more: Partial<Place> = {}): Place => ({ id, kind: id.split(":")[0] as Place["kind"], name: id.split(/[:/]/).at(-1)!, calls: TIMES.map(() => 1), failed: TIMES.map(() => 0), p95: 1, ...more });
/** Orders and cart, one queue of e-mails that waits because the provider refuses, one that waits because its worker went quiet. */
const shop: TrafficMap = {
  times: TIMES, step: 60_000, minutes: 60, routes: [],
  places: [
    place("caller:browsers"), place("caller:schedules"), place("service:api"), place("module:api/orders", { in: "service:api" }), place("module:api/cart", { in: "service:api" }),
    place("queue:mail", { waiting: 278, trouble: { at: 5, says: "Blocked", by: "provider:post" } }), place("queue:ship", { waiting: 12, trouble: { at: 9, says: "Blocked", by: "worker:w/two" } }), place("queue:sync", { waiting: 0 }),
    place("worker:w/one", { in: "service:w", name: "one" }), place("worker:w/two", { in: "service:w", name: "two", trouble: { at: 9, says: "Silent" } }),
    place("database:pg", { name: "Postgres" }), place("table:pg/price", { in: "database:pg" }), place("table:pg/order", { in: "database:pg" }),
    place("provider:post", { trouble: { at: 5, says: "Refuses", share: 0.7 } }), place("provider:tallio"),
  ],
  ribbons: [["caller:browsers", "module:api/orders"], ["caller:browsers", "module:api/cart"], ["module:api/orders", "table:pg/order"], ["module:api/cart", "table:pg/price"], ["module:api/orders", "queue:mail"], ["module:api/orders", "queue:ship"], ["caller:schedules", "queue:sync"], ["queue:sync", "queue:mail"], ["queue:mail", "worker:w/one"], ["queue:mail", "worker:w/two"], ["queue:sync", "worker:w/one"], ["worker:w/one", "provider:post"], ["worker:w/one", "provider:tallio"]].map(([from, to]) => ({ from: from!, to: to!, calls: 600, failed: to === "provider:post" ? 420 : 0 })),
  through: [{ queue: "queue:mail", to: "provider:post", calls: 600 }, { queue: "queue:sync", to: "provider:tallio", calls: 600 }],
};
/** The first day of a small app: one queue, a worker that died and another one. */
const small: TrafficMap = {
  times: TIMES, step: 60_000, minutes: 60, routes: [], through: [],
  places: [place("caller:others"), place("service:api"), place("module:api/orders", { in: "service:api" }), place("queue:mail", { waiting: 3 }), place("worker:w/one", { in: "service:w", name: "one" }), place("worker:w/two", { in: "service:w", name: "two", trouble: { at: 9, says: "Silent" } }), place("cache:redis"), place("database:pg", { name: "Postgres" }), place("table:pg/order", { in: "database:pg" })],
  ribbons: [["caller:others", "module:api/orders"], ["module:api/orders", "table:pg/order"], ["module:api/orders", "cache:redis"], ["module:api/orders", "queue:mail"], ["queue:mail", "worker:w/one"], ["queue:mail", "worker:w/two"]].map(([from, to]) => ({ from: from!, to: to!, calls: 6, failed: 0 })),
};
const SIZE = { width: 1208, height: 848 };
const only = (lit: Set<string>) => [...lit].filter((id) => !id.includes(">")).toSorted();

describe("the path of a row", () => {
  const sheet = sheetOf(flowOf(shop), SIZE);
  test("goes to both ends, and after a shared worker only to what the queue asks for", () => {
    expect(only(pathOf(sheet, "queue:mail"))).toEqual(["caller:browsers", "caller:schedules", "module:api/orders", "provider:post", "queue:mail", "queue:sync", "worker:w/one"]);
    expect(only(pathOf(sheet, "provider:tallio"))).toEqual(["caller:schedules", "provider:tallio", "queue:sync", "worker:w/one"]);
    expect(only(pathOf(sheet, "table:pg/price"))).toEqual(["caller:browsers", "module:api/cart", "table:pg/price"]);
  });
  test("a queue whose worker stopped is drawn to that worker, though nothing goes there any more", () => {
    expect(sheet.ribbons.find(({ from }) => from === "queue:ship")).toMatchObject({ to: "worker:w/two", waits: 12, bad: true });
    // What the stopped one did before is not drawn: it does nothing now.
    expect(sheet.ribbons.some(({ id }) => id === "queue:mail>worker:w/two")).toBeFalse();
  });
  test("trouble stands at the bottom of its column", () => {
    const y = (id: string) => sheet.rows.get(id)!.y;
    expect(y("queue:sync")).toBeLessThan(y("queue:mail"));
    expect(y("queue:mail")).toBeLessThan(y("queue:ship"));
    expect(y("worker:w/one")).toBeLessThan(y("worker:w/two"));
    expect(y("provider:tallio")).toBeLessThan(y("provider:post"));
  });
});

test("on a phone each trouble is told once, from what asks to what refuses", () => {
  expect(chainsOf(flowOf(shop)).map((chain) => chain.map(({ name }) => name))).toEqual([["orders", "mail", "one", "post"], ["orders", "ship", "two"]]);
});

describe("the sheet holds", () => {
  const outside = (bands: Band[], width: number, height: number) => bands.filter(({ x, y, w, rows }) => x < 0 || y < 0 || x + w > width || rows.at(-1)!.y + rows.at(-1)!.h > height).map(({ id }) => id);
  const over = (bands: Band[]) => bands.flatMap((a, i) => bands.slice(i + 1).filter((b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.rows.at(-1)!.y + b.rows.at(-1)!.h && b.y < a.rows.at(-1)!.y + a.rows.at(-1)!.h).map((b) => `${a.id} on ${b.id}`));
  const MAPS = { shop, small, forty: bigMap(), monolith: bigMap({ services: 1, modules: 48 }), "no jobs": bigMap({ services: 3, queues: 0, workers: 0, providers: 2, tables: 4 }), "one route": bigMap({ services: 1, modules: 1, queues: 0, workers: 0, providers: 0, tables: 1 }), "only jobs": bigMap({ services: 0, providers: 3, tables: 0, queues: 4, workers: 1 }) };
  for (const [name, map] of Object.entries(MAPS))
    for (const [width, height] of [[1208, 848], [828, 848], [968, 716], [2300, 1300]] as const)
      test(`${name}, in ${width} by ${height}`, () => {
        const sheet = sheetOf(flowOf(map), { width, height });
        expect(outside(sheet.bands, sheet.width, height)).toEqual([]);
        expect(over(sheet.bands)).toEqual([]);
        for (const { from, to, w, x0, x1, y0, y1 } of sheet.ribbons) {
          const [a, b] = [sheet.rows.get(from)!, sheet.rows.get(to)!];
          expect(x1).toBeGreaterThan(x0);
          expect(w).toBeGreaterThanOrEqual(2);
          expect(w).toBeLessThanOrEqual(40);
          expect(y0).toBeWithin(a.y, a.y + a.h + 1);
          expect(y1).toBeWithin(b.y, b.y + b.h + 1);
        }
        // What is wrong is never among those that did not fit, while there is room for one of its kind.
        const hidden = map.places.filter(({ id, trouble, kind }) => trouble && kind === "provider" && sheet.rowOf.get(id)?.startsWith("more:"));
        expect(hidden).toEqual([]);
      });
  test("a small system stands together, in the middle of its sheet", () => {
    const { rows, bands } = sheetOf(flowOf(small), SIZE);
    const [code, queue] = [rows.get("module:api/orders")!, rows.get("queue:mail")!];
    expect(queue.y - (code.y + code.h)).toBeLessThan(240);
    const [top, end] = [Math.min(...bands.map(({ y }) => y)), Math.max(...[...rows.values()].map(({ y, h }) => y + h))];
    expect(top).toBeGreaterThan(100);
    expect(SIZE.height - end).toBeGreaterThan(top);
  });
  test("nothing is lost: a row that stands for many says how many, and where they are", () => {
    const { rows } = sheetOf(flowOf(bigMap()), SIZE);
    const more = rows.get("more:queue")!;
    expect([...rows.values()].filter(({ column }) => column === 2).reduce((sum, { holds }) => sum + holds.length, 0)).toBe(120);
    expect(more).toMatchObject({ name: `${more.holds.length} more`, list: "/jobs" });
  });
  test("a service opens into its modules, and the others stand aside", () => {
    const { bands } = sheetOf(flowOf(bigMap(), "service:svc-3"), SIZE);
    expect(bands.find(({ id }) => id === "code")).toMatchObject({ title: "warehouse-routing-3", closes: true });
    expect(bands.find(({ id }) => id === "code")!.rows).toHaveLength(6);
  });
});

test("figures and names are said as people say them", () => {
  expect([5_000, 125_000, 12_060_000].map((ms) => lasts(0, ms))).toEqual(["1 min", "2 min", "3 h 21 min"]);
  expect(["order:order_7781", "POST /v1/orders/:id"].map(titleOf)).toEqual(["Order 7781", "POST /v1/orders/:id"]);
});
