import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { forVigie } from "../../server/access/reading.ts";
import { onePage, pageList } from "../../server/api/pages.ts";
import { config } from "../../server/config.ts";
import { takeEvents } from "../../server/ingest/json.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";

/** What people saw of each page, and the release that made one worse. */
const CH = process.env.CLICKHOUSE_URL;
const HOUR = 3_600_000;
const now = Date.now();
const [from, changed] = [now - 24 * HOUR, now - 10 * HOUR];
const env = config.ingest.defaultEnvironment;

type Seen = { route: string; service?: string; at: number; release?: string; press?: number; paint?: number; more?: Record<string, unknown> };
let n = 0;
const view = ({ route, service = "shop-web", at, release = "1", press, paint = 900, more }: Seen) => ({ service, release, environment: env, time: at, operation: "page.viewed", trace_id: (++n).toString(16).padStart(32, "0"), "route.pattern": route, "page.view": `v${n}`, "page.device": n % 3 ? "phone" : "computer", "vitals.lcp": paint, "vitals.fcp": 400, "vitals.ttfb": 100, "vitals.cls": 0.01, "vitals.inp": press, ...more });
const some = (count: number, start: number, end: number, make: (at: number, i: number) => Seen) => Array.from({ length: count }, (_, i) => view(make(start + ((i + 0.5) / count) * (end - start), i)));
const send = async (events: object[]) => void (await takeEvents({ origin: HERE, names: {}, body: async () => new TextEncoder().encode(JSON.stringify(events)) as Uint8Array<ArrayBuffer> }));

beforeAll(async () => {
  if (!CH) return;
  await migrate();
  const button = (press: number, name: string, script: string) => ({ press, more: { "vitals.inpElement": `button "${name}"`, "vitals.inpScript": `/assets/${script} run`, "vitals.inpScriptMs": press / 2 } });
  const slow = some(60, changed, now, (at, i) => ({ route: "/products/:slug", at, release: "2", ...(i % 4 ? button(400, "Add to basket", "price-widget.js") : button(60, "Photo", "app.js")) }));
  const basket = some(150, changed, now, (at) => ({ route: "/basket", at, release: "2" }));
  const broke = (of: object | undefined, name: string, more = {}) => ({ ...of, operation: "page.failed", level: "error", message: name, error: { name, message: name, stack: `    at ${name} (src/${name}.tsx:3:1)` }, ...more });
  await send([
    ...some(350, from, changed, (at) => ({ route: "/basket", at })),
    ...basket,
    ...basket.slice(0, 9).map((of) => broke(of, "Badge")),
    // In a view that was broken already, twice; and in one of its own.
    ...basket.slice(0, 2).flatMap((of) => [1, 2].map((after) => broke(of, "Price", { time: of.time + after }))),
    broke(basket[20], "Price"),
    broke(basket[0], "Total", { time: basket[0]!.time + 3 }),
    // Its view began before the period, and a file of somebody else that was held back.
    broke(basket[30], "Badge", { "page.view": "of yesterday" }),
    ...basket.slice(40, 80).map((of) => ({ ...of, operation: "page.asset_failed", level: "warn", message: "ads.example did not load", "asset.name": "ads.example" })),
    ...some(60, from, changed, (at) => ({ route: "/products/:slug", at, ...button(100, "Add to basket", "app.js") })),
    ...slow,
    ...some(40, from, now, (at) => ({ route: "/lamps", at, paint: 3_100 })),
    ...some(40, from, now, (at) => ({ route: "/", at, press: 50 })),
    ...some(5, from, now, (at) => ({ route: "/rare", at, press: 900 })),
    ...some(30, from, now, (at) => ({ route: "/", service: "admin", at })),
    { ...slow[1], operation: "page.failed", level: "error", message: "x", error: { name: "HydrationMismatch", message: "They differ", stack: "    at Price (src/price.tsx:3:1)" } },
  ]);
  await flushAll();
});
afterAll(async () => {
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("the pages of a site", () => {
  const all = () => forVigie(() => pageList({ env, from, to: now }));
  const one = (page: string, start = from) => forVigie(() => onePage({ env, from: start, to: now, service: "shop-web", page }));

  test("the ones that are wrong come first, by what they are now, and few views are never called wrong", async () => {
    const { rows, services } = await all();
    expect(services).toBe(2);
    expect(rows.map(({ service, page, views, fault, since }) => [service, page, views, fault, since?.version ?? null])).toEqual([
      ["shop-web", "/basket", 500, "errors", "2"],
      ["shop-web", "/products/:slug", 120, "press", "2"],
      ["shop-web", "/lamps", 40, "paint", null],
      ["shop-web", "/", 40, null, null],
      ["admin", "/", 30, null, null],
      ["shop-web", "/rare", 5, null, null],
    ]);
    const [basket, product, lamps] = rows;
    expect(product).toMatchObject({ press: 400, now: { version: "2", press: 400 } });
    // The figure is of the period, and only what is wrong is of the newest release.
    expect(basket).toMatchObject({ failed: 10 / 500, now: { version: "2", failed: 10 / 150 } });
    expect(lamps!.now).toBeNull();
    // Nobody pressed anything there: that is not a press that took no time.
    expect(lamps!.press).toBeNull();
  });

  test("one page says what got worse, with what, since when, and what it was before", async () => {
    const page = await one("/products/:slug");
    expect(page).toMatchObject({ views: 120, press: 400, fault: "press", since: { version: "2" }, before: { press: 100 }, release: { version: "2", press: 400, before: { press: 100 } } });
    expect(page.clicks).toEqual([{ name: 'button "Add to basket"', n: 45, value: 400, share: 1, since: null }]);
    expect(page.scripts.map(({ name, since }) => [name, since])).toEqual([["/assets/price-widget.js run", "2"], ["/assets/app.js run", null]]);
    expect(page.issues).toMatchObject([{ title: "Hydration, <Price>", n: 1 }]);
    expect(page.visitors.map(({ name }) => name)).toEqual(["phone", "computer"]);
    expect(page.series.views.reduce((sum, count) => sum + (count ?? 0), 0)).toBe(120);
    expect(page.load).toMatchObject({ ttfb: 100, firstPaint: 400, largest: 900, hydration: null });
    expect(page.trace).toMatch(/^[\da-f]{32}$/);
  });

  test("the errors of a page are one count: its figure, its chart, its devices and its issues", async () => {
    const page = await one("/basket");
    const sum = (values: readonly (number | null)[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);
    expect(sum(page.series.failed)).toBe(10);
    expect(page.failed * page.views).toBeCloseTo(10);
    expect(sum(page.visitors.map(({ failed }) => failed))).toBe(10);
    expect(page.issues.map(({ n }) => n)).toEqual([9, 1, 0]);
    expect(page).toMatchObject({ fault: "errors", since: { version: "2" }, now: { failed: 10 / 150 }, before: { failed: 0 }, otherIssues: null });
  });

  test("a page that nobody pressed has no press, and one that nobody saw says so", async () => {
    expect(await one("/lamps")).toMatchObject({ press: null, clicks: [], scripts: [], fault: "paint", since: null });
    await expect(one("/nowhere")).rejects.toThrow("Nobody saw this page in this period.");
  });
});
