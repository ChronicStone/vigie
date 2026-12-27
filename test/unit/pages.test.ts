/** What Vigie adds to what a page says: which browser, which country, and which visit, with nothing kept in the browser. */
import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { config } from "../../server/config.ts";
import { browserOf, isBot, siteOf, systemOf } from "../../server/ingest/agent.ts";
import { countryOf } from "../../server/ingest/country.ts";
import { answeredTo, askedIn } from "../../server/ingest/signed-in.ts";
import { arrived, cameBy, forgotten, isOneAddress, keepVisits, left, restarted, visitor, whoIsHere } from "../../server/ingest/visit.ts";

const [MINUTE, HOUR] = [60_000, 3_600_000];

test.each([
  ["Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36", "Chrome 159", "Linux"],
  ["Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.1 Safari/605.1.15", "Safari 19", "macOS"],
  ["Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/159.0.1 Mobile/15E148 Safari/604.1", "Chrome 159", "iOS"],
  ["Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:148.0) Gecko/20100101 Firefox/148.0", "Firefox 148", "Windows"],
  ["Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/142.0.0.0 Mobile Safari/537.36", "Samsung 29", "Android"],
  ["Mozilla/5.0 (Linux; Android 15; CUBOT KINGKONG 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Mobile Safari/537.36", "Chrome 159", "Android"],
  ["curl/8.9.1", undefined, undefined],
])("%s", (agent, browser, system) => expect([browserOf(agent), systemOf(agent), isBot(agent)]).toEqual([browser, system, false]));

test.each([
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; Googlebot/2.1; +http://www.google.com/bot.html) Chrome/159.0.0.0 Safari/537.36",
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/159.0.0.0 Safari/537.36",
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
  "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
  "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/159.0.0.0 Safari/537.36 Chrome-Lighthouse",
])("a bot says so: %s", (agent) => expect(isBot(agent)).toBe(true));

test("a clock says its country, by the old names of zones and by the new ones", () => {
  const all = { "Europe/Paris": "FR", "Europe/Zurich": "CH", "Asia/Calcutta": "IN", "Asia/Kolkata": "IN", "Europe/Kiev": "UA", "Europe/Kyiv": "UA", "America/Buenos_Aires": "AR", "America/Argentina/Buenos_Aires": "AR", "America/New_York": "US", "Australia/Sydney": "AU", "Australia/NSW": "AU", "Pacific/Auckland": "NZ" };
  for (const [zone, country] of Object.entries(all)) expect([zone, countryOf(zone)]).toEqual([zone, country]);
  for (const none of ["UTC", "Etc/GMT+3", "Nowhere/Town", "", undefined, 7]) expect(countryOf(none)).toBeUndefined();
  // Whatever a browser of today can say.
  expect(Intl.supportedValuesOf("timeZone").filter((zone) => !zone.startsWith("Etc/") && zone.includes("/") && !countryOf(zone))).toEqual([]);
});

test("one site is one, whichever of its addresses sent them", () => {
  expect(["www.pinterest.com", "l.instagram.com", "m.facebook.com", "news.ycombinator.com", "t.co", "m.me", "L.Facebook.com"].map(siteOf)).toEqual(["pinterest.com", "instagram.com", "facebook.com", "news.ycombinator.com", "t.co", "m.me", "facebook.com"]);
});

describe("a visit", () => {
  const shop = { id: "shop", dataKey: "" };
  const ada = { ip: "203.0.113.7", userAgent: "Chrome" };
  /** Midnight where this Vigie counts its days, and half past nine before it. */
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone }).format(Date.now() + 3 * 86_400_000);
  const midnight = (() => { let at = Date.parse(`${day}T00:00:00Z`) - 15 * HOUR; while (new Intl.DateTimeFormat("en-CA", { timeZone: config.timezone }).format(at) !== day) at += 15 * MINUTE; return at; })();
  const evening = midnight - 2.5 * HOUR;
  const file = join(config.dataDir, "visits-of-today.json");
  const at = (time: number, who = ada, project = shop) => visitor(project, who, time).did(time).visit;
  beforeEach(forgotten);
  afterAll(forgotten);

  test("is what one browser did without a pause of 30 minutes, and nobody else's", () => {
    const visit = at(evening);
    expect(at(evening + 29 * MINUTE)).toBe(visit);
    expect(at(evening + 58 * MINUTE)).toBe(visit);
    const later = at(evening + 89 * MINUTE);
    expect(later).not.toBe(visit);
    const others = [at(evening + 89 * MINUTE, { ...ada, ip: "203.0.113.8" }), at(evening + 89 * MINUTE, { ...ada, userAgent: "Firefox" }), at(evening + 89 * MINUTE, ada, { id: "till", dataKey: "till" })];
    expect(new Set([visit, later, ...others]).size).toBe(5);
  });

  test("goes on while one page is read for an hour, and what the page does by itself keeps nobody there", () => {
    const noon = midnight - 12 * HOUR;
    const visit = at(noon);
    // It says so when it is left: it began an hour ago, and they were there until now.
    expect(visitor(shop, ada, noon + HOUR).did(noon, noon + HOUR).visit).toBe(visit);
    expect(at(noon + HOUR + 10 * MINUTE)).toBe(visit);
    // The tab stays open and asks for news. It is of that visit, and no sign of them.
    for (const more of [20, 45, 70, 100]) expect(visitor(shop, ada, noon + HOUR + more * MINUTE).of(noon + HOUR + more * MINUTE).visit).toBe(visit);
    expect(at(noon + HOUR + 101 * MINUTE)).not.toBe(visit);
  });

  test("goes on over a restart, and over one that nobody saw coming a few seconds later", () => {
    const visit = at(evening);
    keepVisits(evening + 5_000);
    restarted();
    expect(at(evening + 20 * MINUTE)).toBe(visit);
    keepVisits(evening + 20 * MINUTE + 5_000);
    restarted();
    expect(at(evening + 51 * MINUTE)).not.toBe(visit);
  });

  test("goes on over midnight, and over a restart just after it; the day after, nobody is known", () => {
    const visit = at(midnight - 5 * MINUTE);
    const [other, slow] = [{ ...ada, ip: "203.0.113.8" }, { ...ada, ip: "203.0.113.9" }];
    const second = at(midnight - 4 * MINUTE, other);
    at(midnight - 3 * MINUTE, slow);
    const salt = () => (JSON.parse(readFileSync(file, "utf8")) as { salt: string }).salt;
    keepVisits(midnight - MINUTE);
    const old = salt();
    expect(at(midnight + 4 * MINUTE)).toBe(visit);
    keepVisits(midnight + 5 * MINUTE);
    restarted();
    expect([at(midnight + 20 * MINUTE), at(midnight + 20 * MINUTE, other)]).toEqual([visit, second]);
    expect(salt()).not.toBe(old);
    expect(at(midnight + 40 * MINUTE)).toBe(visit);
    expect(at(midnight + 40 * MINUTE, slow)).not.toBe(second);
    // The salt of the day before is gone from the disk too.
    keepVisits(midnight + 41 * MINUTE);
    expect(readFileSync(file, "utf8")).not.toContain(old);
  });

  test("is written down for this machine's Vigie alone, without the address, the browser or who it is", () => {
    const one = visitor(shop, ada, evening).did(evening);
    arrived(one, { project: "", environment: "PRD", service: "web" }, "/basket", evening);
    askedIn("t1", { project: "", environment: "PRD", service: "web", of: one });
    answeredTo([{ TraceId: "t1", Project: "", LogAttributes: { "user.id": "noor" } }]);
    keepVisits(evening + 1);
    const text = readFileSync(file, "utf8");
    expect(text).toContain(one.visit);
    for (const secret of [ada.ip, ada.userAgent, "noor"]) expect(text).not.toContain(secret);
    expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  test("is here now for five minutes, on the page that they did not leave", () => {
    const web = { project: "", environment: "PRD", service: "web" };
    const here = (time: number, services: string[] = []) => whoIsHere({ project: "", environment: "PRD", services }, time);
    const one = visitor(shop, ada, evening).did(evening);
    arrived(one, web, "/", evening);
    expect(here(evening + MINUTE)).toEqual([{ visit: one.visit, service: "web", began: evening, page: "/", since: evening }]);
    expect(here(evening + MINUTE, ["admin"])).toEqual([]);
    // What it said of the page it left comes after what the next one said.
    arrived(one, web, "/basket", evening + 2_000);
    left(one, web, evening + 1);
    expect(here(evening + MINUTE)).toMatchObject([{ page: "/basket" }]);
    left(one, web, evening + 2_001);
    arrived(one, web, "/basket", evening + 2_000);
    expect(here(evening + MINUTE)[0]!.page).toBeUndefined();
    expect(here(evening + 6 * MINUTE)).toEqual([]);
  });

  test("is of whoever the server said asked, in whichever order they are heard", () => {
    const web = { project: "", environment: "PRD", service: "web" };
    const request = (trace: string, user: string, project = "") => answeredTo([{ TraceId: trace, Project: project, LogAttributes: { "user.id": user } }]);
    const [one, two] = [visitor(shop, ada, evening).did(evening), visitor(shop, { ...ada, ip: "203.0.113.8" }, evening).did(evening)];
    expect(askedIn("a", { ...web, of: one })).toEqual([]);
    expect(request("a", "noor", "till")).toEqual([]);
    expect(request("a", "noor")).toMatchObject([{ Visit: one.visit, UserId: "noor", ServiceName: "web", Environment: "PRD" }]);
    // Said once is enough.
    expect(request("a", "noor")).toEqual([]);
    expect(request("b", "samir")).toEqual([]);
    expect(askedIn("b", { ...web, of: two })).toMatchObject([{ Visit: two.visit, UserId: "samir" }]);
    expect(askedIn("", { ...web, of: two })).toEqual([]);
  });

  test("says when everybody comes from the address of a proxy that Vigie was not told of", () => {
    const web = { project: "", environment: "PRD", service: "web" };
    const from = (ip: string, agents: number, isBehind = false) => { for (let i = 0; i < agents; i++) cameBy(web, { ip, userAgent: `Chrome ${i}`, isBehind }, evening); };
    const is = () => isOneAddress({ project: "", environment: "PRD" }, [], evening);
    from("10.0.0.2", 1, true);
    expect(is()).toBe(false);
    from("10.0.0.2", 2, true);
    expect(is()).toBe(true);
    from("203.0.113.9", 1, true);
    expect(is()).toBe(false);
    forgotten();
    from("203.0.113.9", 4);
    expect(is()).toBe(false);
    from("203.0.113.9", 5);
    expect(is()).toBe(true);
  });
});
