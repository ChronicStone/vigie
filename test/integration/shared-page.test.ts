import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { routeList, routePage } from "../../server/api/routes.ts";
import { routeCall } from "../../server/api/time-lanes.ts";
import { config } from "../../server/config.ts";
import { exec, insert } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

const CH = process.env.CLICKHOUSE_URL;
const now = Math.floor(Date.now() / 1000) * 1000;
const env = config.ingest.defaultEnvironment;
const input = { env, from: now - 3_600_000, to: now };
const PAGES = 30;

/** A page that opens calls the app twice in one trace: its cart asks the database once, its orders ask it fifteen times. Another app, that says nothing of its statements, does the same. */
beforeAll(async () => {
  if (!CH) return;
  await migrate();
  const [logs, spans]: [object[], object[]] = [[], []];
  for (const [service, tells] of [["shop", true], ["stock", false]] as const)
    for (let page = 0; page < PAGES; page++) {
      const [at, trace] = [now - (page + 1) * 60_000, `${service}-${page}`];
      const span = (id: string, parent: string, kind: string, after: number, ms: number, attrs: object = {}) => spans.push({ Timestamp: new Date(at + after).toISOString(), Environment: env, ServiceName: service, TraceId: trace, SpanId: `${trace}-${id}`, ParentSpanId: parent && `${trace}-${parent}`, SpanName: id, SpanKind: kind, Duration: ms * 1e6, StatusCode: "Ok", SpanAttributes: attrs });
      span("page", "", "Client", 0, 400);
      for (const [route, asks] of [["cart", 1], ["orders", 15]] as const) {
        span(route, "page", "Server", 0, 100, { "http.route": `/${service}/${route}` });
        for (let i = 0; i < asks; i++) span(`${route}-${i}`, route, "Client", i * 5, 5, { "db.system": "postgresql", "db.query.text": `SELECT * FROM ${route} WHERE id = $1` });
        logs.push({ Timestamp: new Date(at + 100).toISOString(), Environment: env, ServiceName: service, TraceId: trace, SpanId: `${trace}-${route}`, SeverityText: "info", LogAttributes: { method: "GET", "route.pattern": `/${service}/${route}`, status: "200", outcome: "succeeded", durationMs: "100", ...(tells && { "db.queries": String(asks) }) } });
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
    expect(of("/shop/cart").parts.database).toBeCloseTo(5, 0);
    expect(of("/shop/orders")).toMatchObject({ fault: { kind: "queries", n: 15 } });
    expect(of("/shop/orders").parts.database).toBeCloseTo(75, 0);

    const [cart, orders] = [await read("/shop/cart"), await read("/shop/orders")];
    expect({ fault: cart.fault, repeated: cart.repeated }).toEqual({ fault: null, repeated: null });
    expect(cart.list[0]!.parts.database).toBeCloseTo(5, 0);
    expect(orders).toMatchObject({ fault: { kind: "queries", n: 15 }, repeated: { times: 15 } });
    const lanes = async (route: string) => (await forVigie(() => routeCall({ ...input, method: "GET", route })))!.lanes!;
    for (const [page, route, waited] of [[cart, "/shop/cart", 5], [orders, "/shop/orders", 75]] as const)
      for (const drawn of [page.call!.lanes!, await lanes(route)]) expect(drawn.lanes.filter(({ kind }) => kind === "database").reduce((sum, { took }) => sum + took, 0)).toBeCloseTo(waited, 0);
  });
  test("an app that does not say how much it asks keeps what its traces say", async () => {
    const { rows } = await forVigie(() => routeList(input));
    expect(rows.find(({ route }) => route === "/stock/orders")).toMatchObject({ fault: { kind: "queries", n: 15 } });
    expect((await read("/stock/orders")).fault).toMatchObject({ kind: "queries", n: 15 });
  });
});
