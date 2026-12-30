/** Two customers of one shop who pay at the same moment, and a Vigie that hears what the server of the shop says. The app has `@vigiejs/web` and no `vigie.start()`. */
import { afterAll, expect, spyOn } from "bun:test";
import { event, money, text, vigie } from "../../../../sdk/index.ts";

type Event = Record<string, unknown>;
const heard: Event[] = [];
const known: string[] = [];
const server = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  async fetch(request) {
    if (request.url.endsWith("/v1/definitions")) known.push(...((await request.json()) as { definitions: { id: string }[] }).definitions.map(({ id }) => id));
    else heard.push(...(await request.text()).split("\n").map((line) => JSON.parse(line) as Event));
    return Response.json({});
  },
});
// As the build and the machine of an app say it.
Object.assign(process.env, { VIGIE_URL: `http://127.0.0.1:${server.port}`, VIGIE_SERVICE: "shop-web", VIGIE_ENVIRONMENT: "test" });
const warned = spyOn(console, "warn").mockImplementation(() => {});
afterAll(() => void server.stop(true));

const customer = vigie.context({ customerId: text(), plan: text().optional() });
const checkout = vigie.events("checkout", { paid: event({ order: text(), total: money("EUR"), ...customer.fields }) });
const pause = () => Bun.sleep(Math.random() * 15);

/** A server function of the shop. */
export async function pay(who: string) {
  await pause();
  customer.set({ customerId: who });
  await pause();
  checkout.paid.emit({ order: `of ${who}`, total: 12 });
  await pause();
  return { ok: true };
}

/** `ask`: one request to the framework, which runs `pay` for this one. */
export async function neverMixed(ask: (who: string) => Promise<unknown>, route: string) {
  const all = Array.from({ length: 20 }, (_, i) => `c_${i}`);
  await Promise.all([...all.map(ask), ask("")]);
  const events = () => heard.filter(({ operation }) => operation === "checkout.paid");
  const requests = () => heard.filter((one) => one["route.pattern"] === route);
  for (let i = 0; i < 60 && (events().length < 21 || requests().length < 21 || !known.length); i++) await Bun.sleep(50);
  const traceOf = new Map(requests().map((one) => [one.trace_id, one.customerId ?? ""]));
  // Each request says its own customer, and the event of each is in the trace of its own request.
  expect([...traceOf.values()].toSorted()).toEqual(["", ...all].toSorted());
  expect(events().map(({ order, customerId = "", trace_id }) => [order, customerId, traceOf.get(trace_id)])).toEqual(expect.arrayContaining([...all, ""].map((who) => [`of ${who}`, who, who])));
  // It is of the same app, in the units that Vigie keeps, and nothing was said to be lost.
  expect(events()[0]).toMatchObject({ service: "shop-web", environment: "test", total: 12, "total.currency": "EUR", "vigie.is": "event" });
  expect(events().filter((one) => "build" in one)).toEqual([]);
  expect(known).toEqual(["checkout.paid"]);
  expect(warned.mock.calls.flat().filter((line) => /went nowhere|outside of any request/.test(String(line)))).toEqual([]);
}
