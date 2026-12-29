import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { routeList, routePage } from "../../server/api/routes.ts";
import { splitOf } from "../../server/api/releases.ts";
import { routeCall } from "../../server/api/time-lanes.ts";
import { dt } from "../../server/api/http.ts";
import { config } from "../../server/config.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

const CH = process.env.CLICKHOUSE_URL;
const now = Math.floor(Date.now() / 1000) * 1000;
const env = config.ingest.defaultEnvironment;
const input = { env, from: now - 3_600_000, to: now };
const PAGES = 30;

/** A page that opens calls the app four times in one trace. Another app, that says nothing of its statements, does the same. */
const CALLS = [
  { route: "cart", asks: 1, each: 80 }, // one slow statement
  { route: "orders", asks: 15, each: 3 }, // the same one again and again
  { route: "search", asks: 12, each: 2, differ: true }, // many, and each only once
  { route: "help", asks: 0, each: 0 },
  { route: "ping", asks: 1, each: 0.3 }, // so short that its app says 0
];
beforeAll(async () => {
  if (!CH) return;
  await migrate();
  const [logs, spans]: [object[], object[]] = [[], []];
  for (const [service, tells] of [["shop", () => true], ["stock", () => false], ["till", (page: number) => page < PAGES / 2]] as const)
    for (let page = 0; page < PAGES; page++) {
      const [at, trace] = [now - (page + 1) * 60_000, `${service}-${page}`];
      const span = (id: string, parent: string, kind: string, after: number, ms: number, attrs: object = {}) => spans.push({ Timestamp: new Date(at + after).toISOString(), Environment: env, ServiceName: service, TraceId: trace, SpanId: `${trace}-${id}`, ParentSpanId: parent && `${trace}-${parent}`, SpanName: id, SpanKind: kind, Duration: ms * 1e6, StatusCode: "Ok", SpanAttributes: attrs });
      span("page", "", "Client", 0, 400);
      for (const { route, asks, each, differ } of CALLS) {
        span(route, "page", "Server", 0, 100, { "http.route": `/${service}/${route}` });
        for (let i = 0; i < asks; i++) span(`${route}-${i}`, route, "Client", i * each, each, { "db.system": "postgresql", "db.query.text": `SELECT * FROM ${route}${differ ? `_${"abcdefghijkl"[i]}` : ""} WHERE id = $1` });
        logs.push({ Timestamp: new Date(at + 100).toISOString(), Environment: env, ServiceName: service, TraceId: trace, SpanId: `${trace}-${route}`, SeverityText: "info", ServiceVersion: tells(page) ? "2" : "1", LogAttributes: { method: "GET", "route.pattern": `/${service}/${route}`, status: "200", outcome: "succeeded", durationMs: "100", ...(tells(page) && asks && { "db.queries": String(asks), "db.durationMs": String(Math.round(asks * each)), "db.repeatedQueries": String(differ ? 1 : asks) }) } });
      }
    }
  const lines = (rows: object[]) => rows.map((row) => JSON.stringify(row)).join("\n");
  await insert("logs", lines(logs));
  await insert("spans", lines(spans));
}, 60_000);
afterAll(async () => { if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false }); });

describe.skipIf(!CH)("two routes that one page calls", () => {
  const read = (route: string) => forVigie(() => routePage({ ...input, method: "GET", route }));
  test("each says what it did itself: in the list, on its page, and in the drawing of one call", async () => {
    const { rows } = await forVigie(() => routeList(input));
    const of = (id: string) => rows.find((row) => row.route === id)!;
    expect(of("/shop/cart")).toMatchObject({ fault: null });
    expect(CALLS.map(({ route }) => Math.round(of(`/shop/${route}`).parts.database))).toEqual([80, 45, 24, 0, 0]);
    // Twelve statements that each ran once are not one that is repeated.
    expect(of("/shop/search").fault).toBeNull();
    expect(of("/shop/orders")).toMatchObject({ fault: { kind: "queries", n: 15 } });

    const [cart, orders] = [await read("/shop/cart"), await read("/shop/orders")];
    expect({ fault: cart.fault, repeated: cart.repeated }).toEqual({ fault: null, repeated: null });
    expect(cart.list[0]!.parts.database).toBeCloseTo(80, 0);
    expect(orders).toMatchObject({ fault: { kind: "queries", n: 15 }, repeated: { times: 15 } });
    const lanes = async (route: string) => (await forVigie(() => routeCall({ ...input, method: "GET", route })))!.lanes!;
    for (const [page, route, waited] of [[cart, "/shop/cart", 80], [orders, "/shop/orders", 45]] as const)
      for (const drawn of [page.call!.lanes!, await lanes(route)]) expect(drawn.lanes.filter(({ kind }) => kind === "database").reduce((sum, { took }) => sum + took, 0)).toBeCloseTo(waited, 0);
  });
  test("a release is not told that the database slowed what never asks it", async () => {
    const split = (route: string) => splitOf("Kind = 'request' AND Route = {route:String}", { env, route, services: ["shop"], from: dt(input.from), at: dt(now - (PAGES / 2) * 60_000), to: dt(now) });
    expect((await split("/shop/help"))!.after).toMatchObject({ database: 0, code: 100 });
    expect((await split("/shop/cart"))!.before).toMatchObject({ database: 80, code: 20 });
  });
  test("an app that begins to count with a release did not ask its database any more than before", async () => {
    const split = await splitOf("Kind = 'request' AND Route = '/till/cart'", { env, services: ["till"], from: dt(input.from), at: dt(now - (PAGES / 2 + 0.5) * 60_000), to: dt(now) });
    expect([split!.before.database, split!.after.database]).toEqual([expect.closeTo(100, 0), 80]);
  });
  test("an app that does not say how much it asks keeps what its traces say", async () => {
    const { rows } = await forVigie(() => routeList(input));
    expect(rows.find(({ route }) => route === "/stock/orders")).toMatchObject({ fault: { kind: "queries", n: 15 } });
    expect((await read("/stock/orders")).fault).toMatchObject({ kind: "queries", n: 15 });
  });
});
