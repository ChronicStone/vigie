/** Visits, from what a page sends to the lines that the Web screens read. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { whileAsked } from "../../server/access/asking.ts";
import { config } from "../../server/config.ts";
import { countBots, flushAll } from "../../server/ingest/pipeline.ts";
import { handleIngest } from "../../server/ingest/routes.ts";
import { forgotten } from "../../server/ingest/visit.ts";
import { exec, query } from "../../server/lib/clickhouse.ts";
import { migrate } from "../../server/schema.ts";
import { createToken } from "../../server/state/tokens.ts";
import { owner, startAccounts } from "../support/new-server.ts";

const CH = process.env.CLICKHOUSE_URL;
const env = config.mainEnvironment;
const keyWas = config.ingest.requireKey;
const keys = { app: "", page: "" };
const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1";
const NOW = Date.now();
type From = { ip?: string; agent?: string };
const page = async (events: object[], { ip = "203.0.113.7", agent = SAFARI }: From = {}) => {
  const answer = await whileAsked({ id: "1", ip, userAgent: agent }, () => handleIngest(new Request(`http://vigie.test/v1/events?key=${keys.page}&sent=${Date.now()}`, { method: "POST", headers: { origin: "https://shop.example" }, body: JSON.stringify(events) })));
  expect(answer!.status).toBe(200);
  return answer!.json() as Promise<{ accepted: number; bots?: number }>;
};
const app = async (events: object[]) => void (await handleIngest(new Request("http://vigie.test/v1/events", { method: "POST", headers: { authorization: `Bearer ${keys.app}` }, body: JSON.stringify(events) })));
const view = (route: string, ago: number, stayed: number, more: object = {}) => ({ operation: "page.viewed", version: "2.4.0", time: NOW - ago, "route.pattern": route, "page.view": crypto.randomUUID().slice(0, 16), "page.stayedMs": stayed, "page.zone": "Europe/Zurich", "page.language": "fr", "page.device": "phone", ...more });
type Line = { visit: string; views: number; stayed: number; errors: number; user: string; country: string; browser: string; system: string; first: object; pages: { At: string; Page: string; Ms: number; Broke: boolean }[]; failed: { Page: string }[]; pressed: string[] };
const lines = () => query<Line>("SELECT Visit AS visit, sum(Views) AS views, sum(StayedMs) AS stayed, sum(Errors) AS errors, max(UserId) AS user, max(Country) AS country, max(Browser) AS browser, max(System) AS system, min(First) AS first, arraySort(groupArrayArray(Pages)) AS pages, groupArrayArray(Failed) AS failed, arraySort(groupUniqArrayArray(Pressed)) AS pressed FROM visits GROUP BY Visit ORDER BY min(Began)");

beforeAll(async () => {
  if (!CH) return;
  await startAccounts(config.environments);
  await migrate();
  config.ingest.requireKey = true;
  keys.app = createToken({ kind: "ingest", name: "Shop", environment: env }, owner).secret;
  keys.page = createToken({ kind: "browser", name: "shop-web", environment: env, sites: ["https://shop.example"] }, owner).secret;
}, 60_000);
afterAll(async () => {
  config.ingest.requireKey = keyWas;
  forgotten();
  if (CH) await exec(`DROP DATABASE IF EXISTS ${config.clickhouse.database} SYNC`, { withDatabase: false });
});

describe.skipIf(!CH)("a visit", () => {
  test("is one line, with where it came from, each page, what broke and who the server said it was", async () => {
    const trace = "4bf92f3577b34da6a3ce929d0e0e4736";
    await page([{ span: "load /", trace_id: trace, span_id: "00f067aa0ba902b7", time: NOW - 300_000, durationMs: 400 }]);
    await app([{ service: "shop", method: "GET", "route.pattern": "/v1/me", status: 200, durationMs: 9, trace_id: trace, user: { id: "noor" }, time: NOW - 299_900 }]);
    await page([
      view("/", 300_000, 60_000, { trace_id: trace, "page.referrer": "l.instagram.com", "page.source": "letter", "page.campaign": "Letter of December", "page.clicks": [{ name: 'button "Lamps"', at: 900 }] }),
      view("/basket", 240_000, 30_000, { "page.clicks": [{ name: 'button "Pay now"', at: 4_000 }], "calls.broken": 1 }),
      { operation: "page.failed", level: "error", message: "TypeError: no total", error: { name: "TypeError", message: "no total" }, time: NOW - 215_000, "route.pattern": "/basket", "page.view": "aa" },
    ]);
    // Somebody else, behind the same address.
    await page([view("/", 200_000, 5_000)], { agent: SAFARI.replace("Version/26", "Version/19") });
    await flushAll();
    const [noor, other, ...rest] = await lines();
    expect(rest).toEqual([]);
    expect(noor).toMatchObject({ views: 2, stayed: 90_000, errors: 2, user: "noor", country: "CH", browser: "Safari 26", system: "iOS", pressed: ['button "Lamps"', 'button "Pay now"'] });
    expect(noor!.first).toMatchObject({ Page: "/", Referrer: "instagram.com", Source: "letter", Medium: "", Campaign: "Letter of December", Release: "2.4.0" });
    expect(noor!.pages.map(({ Page, Ms, Broke }) => [Page, Ms, Broke])).toEqual([["/", 60_000, false], ["/basket", 30_000, true]]);
    expect(noor!.failed.map(({ Page }) => Page)).toEqual(["/basket"]);
    expect(other).toMatchObject({ views: 1, user: "", browser: "Safari 19", failed: [] });
    // The zone said its country, and is kept nowhere.
    const [{ kept }] = (await query<{ kept: number }>("SELECT (SELECT countIf(toString(LogAttributes) LIKE '%Zurich%') FROM logs) + (SELECT countIf(toString(SpanAttributes) LIKE '%Zurich%') FROM spans) AS kept")) as [{ kept: number }];
    expect(kept).toBe(0);
  });

  test("of a bot that says its name is counted, and nothing of it is kept", async () => {
    const before = (await lines()).length;
    const answer = await page([view("/", 1_000, 100), view("/basket", 900, 100), { span: "load /", trace_id: "a".repeat(32), span_id: "b".repeat(16), time: NOW }], { agent: "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)" });
    expect(answer).toEqual({ accepted: 0, bots: 3 });
    countBots({ project: "", environment: env, service: "shop-web" });
    await flushAll();
    expect(await query("SELECT ServiceName AS service, sum(Views) AS views FROM bots GROUP BY service")).toEqual([{ service: "shop-web", views: 3 }]);
    expect((await lines()).length).toBe(before);
  });

  test("a page cannot say which visit it is of, nor from which country; a server that speaks for its pages can", async () => {
    await page([view("/", 100_000, 100, { "page.visit": "mine", "page.country": "XX", "page.browser": "Mosaic 1" })], { ip: "203.0.113.99" });
    await app([{ ...view("/", 90_000, 100), service: "tunnel", "page.visit": "theirs", "page.country": "PT", "page.browser": "Firefox 148" }]);
    await flushAll();
    const all = await lines();
    expect(all.some(({ visit, country }) => visit === "mine" || country === "XX")).toBe(false);
    expect(all.find(({ visit }) => visit === "theirs")).toMatchObject({ country: "PT", browser: "Firefox 148" });
  });
});
