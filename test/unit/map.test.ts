import { expect, test } from "bun:test";
import { className, stopsOf, type WaySpan } from "../../server/api/map-ways.ts";
import { calleeOf, moduleName, tellApart } from "../../server/api/map.ts";
import { failingSince } from "../../server/api/map-trouble.ts";

const steady = (values: number[]) => ({ calls: values.map(() => 10), failed: values });

test("a trouble starts at the first call that failed, and is over when calls work again", () => {
  expect(failingSince(steady([0, 0, 0, 0, 0, 6, 7, 6, 8]))).toEqual({ step: 5, share: 27 / 40 });
  expect(failingSince(steady([0, 6, 7, 6, 8, 0, 0, 0, 0, 0]))).toBeNull();
  expect(failingSince(steady([1, 0, 0, 1, 0, 0, 1, 0, 0]))).toBeNull();
  // One call in one failed: true, and nobody should be woken by it.
  expect(failingSince({ calls: [0, 0, 1], failed: [0, 0, 1] })).toBeNull();
  // Dated from the first one, also when it comes in slowly.
  expect(failingSince({ calls: Array(60).fill(1), failed: Array.from({ length: 60 }, (_, i) => Number(i >= 46)) })).toEqual({ step: 46, share: 1 });
  // One that failed long before is another story.
  expect(failingSince(steady([0, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 5, 6, 5, 6]))?.step).toBe(11);
  // Two quiet minutes in the middle are not a recovery.
  expect(failingSince({ calls: [10, 10, 10, 0, 0, 10, 10], failed: [0, 9, 9, 0, 0, 9, 9] })?.step).toBe(1);
});

test("a file is a class, a folder is a module, a host is a provider", () => {
  expect(["payment-ingest.handler", "orders.service", "cart_controller", "Payment"].map(className)).toEqual(["PaymentIngestHandler", "OrdersService", "CartController", "Payment"]);
  expect(["checkout", "order_lines", "search-index"].map(moduleName)).toEqual(["Checkout", "Order lines", "Search index"]);
  expect(calleeOf("postgresql")).toEqual({ id: "database:postgresql", kind: "database", name: "Postgres" });
  expect(calleeOf("redis").kind).toBe("cache");
  expect(["api.paynest.example", "10.0.0.4", "mailhog"].map((host) => calleeOf(host).name)).toEqual(["Paynest", "10.0.0.4", "mailhog"]);
});

test("hosts of one company are told apart by what only they have", () => {
  const of = (...hosts: string[]) => [...tellApart(hosts.map((host) => ({ host, name: calleeOf(host).name }))).values()];
  expect(of("maps.parcelo.example", "track.parcelo.example", "api.paynest.example")).toEqual(["Parcelo maps", "Parcelo track", "Paynest"]);
  expect(of("eu.a.parcelo.example", "eu.b.parcelo.example")).toEqual(["Parcelo a", "Parcelo b"]);
});

test("a way adds up the time spent in each place, without the time of what it called", () => {
  const span = (trace: string, id: string, parent: string, at: number, took: number, more: Partial<WaySpan> = {}): WaySpan => ({ trace, id, parent, at, took, service: "api", module: "", file: "", callee: "", job: "", failed: false, ...more });
  const one = (trace: string, start: number, slow: number) => [
    span(trace, "root", "", start, 20 + slow),
    span(trace, "cart", "root", start + 2, 10 + slow, { module: "cart", file: "cart_controller" }),
    span(trace, "sql1", "cart", start + 3, slow, { callee: "postgresql" }),
    span(trace, "sql2", "cart", start + 6, 4, { callee: "postgresql" }),
  ];
  const stops = stopsOf([...one("a", 1000, 10), ...one("b", 5000, 30)], (trace) => (trace === "a" ? 1000 : 5000));
  expect(stops.map(({ id, took, calls }) => [id, took, calls])).toEqual([["service:api", 10, 1], ["class:api/cart/CartController", 6, 1], ["database:postgresql", 24, 2]]);
});
