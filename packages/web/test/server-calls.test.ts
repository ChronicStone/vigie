/** Which of the calls that a server makes for a page say whose page it is. */
import { afterAll, beforeEach, expect, test } from "bun:test";
import { channel } from "node:diagnostics_channel";
import { listenToCalls } from "../src/server/calls.ts";
import { begin, within } from "../src/server/request.ts";

const all = globalThis as Record<symbol, unknown>;
const OPEN = Symbol.for("vigie.server");
beforeEach(() => void (all[OPEN] = { url: "https://vigie.example.com", origins: ["https://api.shop.example"], send: () => {}, flush: async () => {} }));
afterAll(() => delete all[OPEN]);
listenToCalls();

/** As Node says it of its `fetch`, while a page of `https://shop.example` is made. */
function calls(origin: string, headers: string[] = [], host = "https://shop.example") {
  const added: Record<string, string> = {};
  const request = { origin, path: "/v1/orders?of=lea", method: "GET", headers, addHeader: (name: string, value: string) => void (added[name] = value) };
  const one = begin("GET", `${host}/orders/7781`);
  within(one, () => channel("undici:request:create").publish({ request }));
  return added.traceparent?.includes(one.trace) ?? false;
}

test.each([
  ["https://shop.example", true],
  ["https://api.shop.example", true],
  // The API beside it, in Docker, in a cluster or on this machine: no name of the internet.
  ["http://api:3333", true],
  ["http://localhost:3333", true],
  ["http://10.0.4.2:8080", true],
  ["http://orders.shop.internal", true],
  ["https://api.payments.example", false],
  ["https://www.api.shop.example", false],
  ["https://shop.example.attacker.example", false],
  ["http://11.0.4.2", false],
  ["https://vigie.example.com", false],
])("%s is given the trace: %s", (origin, given) => {
  expect(calls(origin)).toBe(given);
});

test("without a Vigie to ask, nobody else is given one either", () => {
  delete all[OPEN];
  expect([calls("https://api.payments.example"), calls("https://shop.example")]).toEqual([false, true]);
});
