import { expect, test } from "bun:test";
import { type AppJson } from "../../sdk/json/index.ts";
import { joined, partsOf, type Whole } from "../../server/definitions/parts.ts";
import { app } from "../support/app.ts";

const order = (label?: string): Partial<AppJson> => ({ entities: { order: { ids: ["order.id"], ...(label && { label }) } } });
const paid: Partial<AppJson> = { events: { "order.paid": { is: "event", id: "order.paid", fields: {} } } };
const quiet: Partial<AppJson> = { alerts: { quiet: { on: { key: "event:order.paid" }, measure: "count", when: { below: 1 }, over: "1h" } } };
const shop: Partial<AppJson> = { project: { id: "shop", names: { "api.pay.example": "Pay" } } };
const says = (...all: Partial<AppJson>[]) => ({ app: app(Object.assign({}, ...all) as Partial<AppJson>), places: { "entities/order": `${all.length}.ts:1` } });
const EMPTY: Whole = { app: app(), places: {}, owners: {} };
const has = ({ app: { format: _, project: about, ...kinds } }: Whole) => [...Object.entries(kinds).flatMap(([kind, all]) => Object.keys(all).map((id) => `${kind}/${id}`)), ...(about ? ["project"] : [])].toSorted();

const buying: Partial<AppJson> = { flows: { buying: { follow: "visit", steps: [{ name: "cart", on: { key: "page:/cart" } }] } } };
const api = says(order(), paid, quiet, shop);
const web = says(order(), buying);

test("two apps of one project: each removes only what it defined", () => {
  const both = joined(joined(EMPTY, "api", api), "web", web);
  expect(has(both)).toEqual(["alerts/quiet", "entities/order", "events/order.paid", "flows/buying", "project"]);
  expect(partsOf(both)).toEqual(["api", "web"]);
  // The entity is imported by both: it stays until the last of them drops it.
  const less = joined(both, "api", says(paid));
  expect(has(less)).toEqual(["entities/order", "events/order.paid", "flows/buying"]);
  expect(less.owners).toEqual({ "flows/buying": ["web"], "entities/order": ["web"], "events/order.paid": ["api"] });
  expect(has(joined(less, "web", { app: app(), places: {} }))).toEqual(["events/order.paid"]);
});

test("a project with one place never hears of parts", () => {
  const one = joined(EMPTY, "main", api);
  expect(one).toMatchObject({ app: api.app, owners: {} });
  expect(has(joined(one, "main", web))).toEqual(["entities/order", "flows/buying"]);
});

test("once apps have names, each takes over what it says, and the rest waits for its own", () => {
  const before = joined(EMPTY, "main", says(order(), paid, quiet, shop, buying));
  const first = joined(before, "api", api);
  expect(has(first)).toEqual(has(before));
  expect(partsOf(first)).toEqual(["api", "main"]);
  expect(partsOf(joined(first, "web", web))).toEqual(["api", "web"]);
});

test("whoever had a thing first says what it is, in whatever order they are applied", () => {
  const baskets = says(order("Baskets"));
  const both = joined(joined(EMPTY, "api", api), "web", baskets);
  expect(both.app.entities.order!.label).toBeUndefined();
  expect(both).toMatchObject({ owners: { "entities/order": ["api", "web"] }, places: { "entities/order": "4.ts:1" }, differs: [{ at: "entities/order", by: "api" }] });
  expect(joined(both, "web", says(order())).differs).toEqual([]);
  expect(joined(both, "api", says(order("Orders"))).app.entities.order!.label).toBe("Orders");
  // The first one dropped it: the other says it from its next time on.
  expect(joined(joined(both, "api", says(paid)), "web", baskets).app.entities.order!.label).toBe("Baskets");
});
