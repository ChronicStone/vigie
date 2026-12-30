/** The screens Web, on a real store: what they say of a week, of nobody, of one visit and of far too many pages. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { type AppFlowJson, type AskJson } from "../../sdk/json/index.ts";
import { localAccess } from "../../server/access/can.ts";
import { reading, type Reading } from "../../server/access/reading.ts";
import { DEFAULT_PROJECT } from "../../server/access/store.ts";
import { explore } from "../../server/api/explore.ts";
import { type Actor } from "../../server/api/http.ts";
import { oneVisit, visitList, webOverview, type VisitsInput, type WebInput } from "../../server/api/web.ts";
import { keepFlows } from "../../server/definitions/flow-lines.ts";
import { boundsOf } from "../../server/definitions/show.ts";
import { keep } from "../../server/definitions/store.ts";
import { flushAll } from "../../server/ingest/pipeline.ts";
import { HERE } from "../../server/ingest/origin.ts";
import { handleIngest } from "../../server/ingest/routes.ts";
import { forgotten } from "../../server/ingest/visit.ts";
import { exec } from "../../server/lib/clickhouse.ts";
import { answer } from "../../server/query/index.ts";
import { migrate } from "../../server/schema.ts";
import { db } from "../../server/state/db.ts";
import { app } from "../support/app.ts";
import { startAccounts } from "../support/new-server.ts";

const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
/** Noon of a day, whatever the hour is now: a visit of an hour ago would otherwise be of yesterday, one time in twenty-four. */
const NOW = Math.floor(Date.now() / DAY) * DAY - 12 * HOUR;
const env = "DEV";
const by: Actor = { id: "ada", name: "Ada", through: "app", access: localAccess() };
const seen: Reading = { project: HERE.project, environments: null, people: "shown" };
const hex = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("hex");

type Page = { page: string; ms: number; clicks?: { name: string; at: number; trace?: string }[]; broken?: boolean; failed?: string; trace?: string };
/** A visit, as a server that knows it sends it. */
function visit(id: string, ago: number, pages: Page[], { user, ...facts }: Record<string, string | undefined> = {}, service = "shop-web") {
  let at = NOW - ago;
  return pages.flatMap(({ page, ms, clicks, broken, failed, trace = hex(16) }, i) => {
    const about = { service, environment: env, time: at, "route.pattern": page, "page.visit": id, "page.view": `${id}-${i}`, trace_id: trace, version: facts.release ?? "2.4.0", ...(user && { user: { id: user } }) };
    const first = i ? {} : { "page.referrer": facts.from, "page.campaign": facts.campaign };
    const events = [
      { ...about, operation: "page.viewed", "page.stayedMs": ms, "page.device": facts.device ?? "phone", "page.country": facts.country ?? "FR", "page.browser": facts.browser ?? "Safari 26", "page.language": "fr", "page.sample": facts.sample, ...first, ...(clicks && { "page.clicks": clicks }), ...(broken && { "calls.broken": 1 }) },
      ...(failed ? [{ ...about, time: at + ms / 2, operation: "page.failed", level: "error", message: failed, error: { name: "TypeError", message: failed } }] : []),
    ];
    at += ms;
    return events;
  });
}
const send = async (events: object[]) => {
  for (let i = 0; i < events.length; i += 900) expect((await handleIngest(new Request("http://vigie.test/v1/events", { method: "POST", body: JSON.stringify(events.slice(i, i + 900)) })))!.status).toBe(200);
  await flushAll();
};
const buying: AppFlowJson = { label: "Buying", follow: "visit", within: "1h", steps: [{ name: "product", on: { key: "page:/products/:slug" } }, { name: "basket", label: "Add to basket", on: { key: "click:Add to basket" } }, { name: "paid", on: { key: "route:POST /checkout" } }] };
const week = { env, from: NOW - 7 * DAY, to: NOW };
const overview = (more: Partial<WebInput> = {}, as = seen) => reading(as, () => webOverview({ ...week, ...more }, by));
const list = (more: Partial<VisitsInput> = {}, as = seen) => reading(as, () => visitList({ ...week, ...more }, by));
const one = (id: string, more: Partial<WebInput> = {}) => reading(seen, () => oneVisit({ ...week, ...more, id }, by));
const ask = async (question: AskJson) => {
  const told = await reading(seen, () => answer(question, boundsOf(DEFAULT_PROJECT, { env, from: week.from, to: week.to }, by)));
  if (told.state !== "measured") return told.state === "failed" ? `${told.problem.at}: ${told.problem.says}` : told.because;
  const { data } = told;
  return data.shape === "one" ? data.value : data.shape === "groups" ? Object.fromEntries(data.groups.map(({ by, value }) => [Object.values(by).join(" "), value])) : data;
};

// The first one holds the digits of a card, as one trace in 1,250 does: it must still lead to its request.
const [pressed, failing] = ["ab4242424242424242abcdefabcdefab", hex(16)];
const product = { page: "/products/:slug", ms: 62_000 };
const EVENTS = [
  // Camille came from Instagram, and could not pay.
  ...visit("camille", 2 * HOUR, [{ page: "/", ms: 20_000 }, { ...product, clicks: [{ name: 'button "Add to basket"', at: 27_000 }] }, { page: "/basket", ms: 200_000, clicks: [{ name: 'button "Pay"', at: 4_000, trace: failing }], broken: true }], { from: "instagram.com", user: "camille" }),
  { service: "shop-web", environment: env, span: "POST /checkout", kind: "client", trace_id: failing, span_id: hex(8), time: NOW - 2 * HOUR + 86_000, durationMs: 300, failed: true, "http.request.method": "POST", "http.response.status_code": 500, "url.template": "/checkout" },
  { service: "shop", environment: env, method: "POST", "route.pattern": "/checkout", status: 500, outcome: "failed", durationMs: 280, trace_id: failing, time: NOW - 2 * HOUR + 86_010, level: "error", error: { name: "PaymentRefused", message: "The bank said no" } },
  // Hugo paid.
  ...visit("hugo", 5 * HOUR, [{ ...product, clicks: [{ name: 'button "Add to basket"', at: 9_000 }] }, { page: "/basket", ms: 30_000, clicks: [{ name: 'button "Pay"', at: 4_000, trace: pressed }] }, { page: "/thanks", ms: 5_000 }], { campaign: "Letter of December", user: "hugo", device: "computer", country: "BE" }),
  { service: "shop", environment: env, method: "POST", "route.pattern": "/checkout", status: 200, durationMs: 180, trace_id: pressed, time: NOW - 5 * HOUR + 66_100 },
  // Somebody saw one page and left, and somebody's page broke.
  ...visit("one", 26 * HOUR, [{ page: "/", ms: 9_000 }], { from: "google.com" }),
  ...visit("broke", 27 * HOUR, [{ page: "/", ms: 4_000 }, { page: "/products/:slug", ms: 10_000, failed: "price is not defined" }, { page: "/", ms: 6_000 }], { from: "google.com", browser: "", country: "" }),
  // The week before.
  ...visit("old", 8 * DAY, [{ page: "/", ms: 9_000 }, { page: "/basket", ms: 9_000 }], { from: "google.com", release: "2.3.0" }),
];

describe.skipIf(!process.env.CLICKHOUSE_URL)("Web", () => {
  beforeAll(async () => {
    await startAccounts();
    await migrate();
    keep(DEFAULT_PROJECT, { app: app({ flows: { buying } }), places: {}, by: "Ada", note: "" });
    await keepFlows();
  }, 60_000);
  afterAll(async () => {
    forgotten();
    for (const table of ["definitions", "flow_kept", "flow_day", "settings"]) db.query(`DELETE FROM ${table}`).run();
    if (process.env.CLICKHOUSE_URL) await exec(`DROP DATABASE IF EXISTS ${process.env.CLICKHOUSE_DATABASE ?? "vigie"} SYNC`, { withDatabase: false });
  });

  test("nobody ever came: nothing is a number that means something", async () => {
    const said = await overview();
    expect(said).toMatchObject({ sites: [], last: null, here: 0, sample: null, isOneAddress: false, bots: 0, from: { rows: [], others: null } });
    expect(Object.fromEntries(Object.entries(said.figures).map(([name, { value, before, bad }]) => [name, [value, before, bad]]))).toEqual({ visits: [0, null, false], views: [0, null, false], signedIn: [null, null, false], onePage: [null, null, false], time: [null, null, false], error: [null, null, false] });
    expect(said.pages.seen).toEqual({ rows: [], more: 0 });
    expect(await list()).toMatchObject({ rows: [], next: null, counts: { all: 0, error: 0, done: 0 }, end: "Paid" });
  }, 20_000);

  test("one visit", async () => {
    await send(visit("alone", 20 * DAY, [{ page: "/", ms: 9_000 }]));
    const then = { from: NOW - 21 * DAY, to: NOW - 19 * DAY };
    expect((await overview(then)).figures).toMatchObject({ visits: { value: 1 }, onePage: { value: 1 }, time: { value: 9_000 }, error: { value: 0, bad: false } });
    expect((await list(then)).rows).toMatchObject([{ id: "alone~shop-web", who: null, from: "", pages: [{ page: "/", ms: 9_000, bad: false }], time: 9_000, error: false }]);
    // Nobody this week: what was last seen is said.
    expect((await overview()).last).toEqual({ at: NOW - 20 * DAY, page: "/", service: "shop-web" });
  }, 20_000);

  test("a week: the figures, the pages, where they came from and how many paid", async () => {
    await send(EVENTS);
    const said = await overview();
    expect(said.sites).toEqual(["shop-web"]);
    const { visits, views, signedIn, onePage, time, error } = said.figures;
    expect([visits.value, visits.before, views.value, views.before]).toEqual([4, 1, 10, 2]);
    expect([signedIn.value, onePage.value, time.value, error.value]).toEqual([0.5, 0.25, expect.any(Number), 0.5]);
    expect(visits.line.reduce((sum: number, n) => sum + (n ?? 0), 0)).toBe(4);
    expect(visits.beforeLine.reduce((sum: number, n) => sum + (n ?? 0), 0)).toBe(1);
    expect(said.pages.seen.rows.find(({ page }) => page === "/")).toMatchObject({ visits: 3, onePage: 1 / 3, time: 6_000, error: 0 });
    expect(said.pages.seen.rows.find(({ page }) => page === "/products/:slug")).toMatchObject({ visits: 3, error: 1 / 3, bad: false });
    expect(said.pages.arrived.rows.map(({ page, visits }) => [page, visits])).toEqual([["/", 3], ["/products/:slug", 1]]);
    expect(said.pages.left.rows.map(({ page, visits }) => [page, visits])).toEqual([["/", 2], ["/basket", 1], ["/thanks", 1]]);
    expect(said.from).toEqual({ rows: [{ value: "google.com", visits: 2, done: 0 }, { value: "Letter of December", visits: 1, done: 1 }, { value: "instagram.com", visits: 1, done: 0 }], others: null });
    expect(said.country.rows.map(({ value, visits }) => [value, visits])).toEqual([["FR", 2], ["", 1], ["BE", 1]]);
    expect(said.browser.rows.map(({ value, visits }) => [value, visits])).toEqual([["Safari 26", 3], ["", 1]]);
    expect(said.flow).toMatchObject({ id: "buying", title: "Buying", end: "Paid", drop: null });
    expect(said.flow!.steps.map(({ label, reached }) => [label, reached])).toEqual([["Product", 3], ["Add to basket", 2], ["Paid", 1]]);
  }, 20_000);

  test("only some of them: every figure is of those", async () => {
    const insta = await overview({ only: { from: "instagram.com" } });
    expect([insta.figures.visits.value, insta.flow!.steps.map(({ reached }) => reached)]).toEqual([1, [1, 1, 0]]);
    expect((await overview({ only: { page: "/thanks" } })).flow!.steps.map(({ reached }) => reached)).toEqual([1, 1, 1]);
    expect((await overview({ only: { browser: "" } })).figures.visits.value).toBe(1);
    expect((await overview({ only: { release: "2.4.0", device: "computer" } })).figures.visits.value).toBe(1);
    expect((await overview({ services: "elsewhere" })).figures.visits.value).toBe(0);
  }, 20_000);

  test("the list: what each one did, who paid, who met an error, and a search", async () => {
    const all = await list();
    expect(all.counts).toEqual({ all: 4, error: 2, done: 1 });
    expect(all.rows.map(({ id }) => id.split("~")[0])).toEqual(["camille", "hugo", "one", "broke"]);
    expect(all.rows[0]).toMatchObject({ who: { id: "camille" }, from: "instagram.com", error: true, done: false, here: false, time: 282_000, pages: [{ bad: false }, { bad: false }, { page: "/basket", bad: true }] });
    expect(all.rows[1]).toMatchObject({ done: true, pages: [{ done: false }, { page: "/basket", done: true }, { done: false }] });
    expect(all.rows[3]!.pages.map(({ bad }) => bad)).toEqual([false, true, false]);
    const names = async (more: Partial<VisitsInput>) => (await list(more)).rows.map(({ id }) => id.split("~")[0]);
    expect(await names({ which: "error" })).toEqual(["camille", "broke"]);
    expect(await names({ which: "done" })).toEqual(["hugo"]);
    expect(await names({ q: "thanks" })).toEqual(["hugo"]);
    expect(await names({ q: "add to BASKET" })).toEqual(["camille", "hugo"]);
    expect(await names({ q: "camille" })).toEqual(["camille"]);
    expect(await names({ which: "here" })).toEqual([]);
  }, 20_000);

  test("one visit, page by page: the press, what it called, how it answered, and the issue", async () => {
    const camille = await one("camille~shop-web");
    expect(camille).toMatchObject({ who: { id: "camille" }, from: "instagram.com", device: "phone", country: "FR", browser: "Safari 26", release: "2.4.0", error: true, done: false, here: false, failedAt: "Paid", closed: 282_000 });
    expect(camille.pages.map(({ page, at, ms, bad }) => [page, at, ms, bad])).toEqual([["/", 0, 20_000, false], ["/products/:slug", 20_000, 62_000, false], ["/basket", 82_000, 200_000, true]]);
    expect(camille.pages[1]!.did).toEqual([{ at: 47_000, kind: "pressed", says: "Add to basket", call: null, trace: null, issue: null }]);
    const [pay] = camille.pages[2]!.did;
    expect(pay).toMatchObject({ at: 86_000, kind: "pressed", says: "Pay", call: { method: "POST", route: "/checkout", status: 500, ms: 300, failed: true }, trace: failing });
    expect(camille.issue).toBe(pay!.issue);
    expect(pay!.issue).toBeString();
    const broke = await one("broke~shop-web");
    expect(broke.pages[1]!.did).toMatchObject([{ kind: "failed", says: expect.stringMatching(/price is not defined/i), issue: expect.any(String) }]);
    expect(await one("hugo")).toMatchObject({ done: true, failedAt: null });
    await expect(one("nobody~shop-web")).rejects.toThrow("not in this period");
  }, 20_000);

  test("who may not know people sees another name, the same everywhere", async () => {
    const blind: Reading = { project: HERE.project, environments: null, people: new Set() };
    const [camille] = (await list({}, blind)).rows;
    expect(camille!.who!.name).toMatch(/^person-[0-9a-f]{10}$/);
    expect((await reading(blind, () => oneVisit({ ...week, id: "camille~shop-web" }, by))).who).toEqual(camille!.who);
    expect((await list({ q: "camille" }, blind)).rows).toEqual([]);
  }, 20_000);

  test("asked as anything else: visits, their views, and a flow split by what is known of them", async () => {
    expect(await ask({ from: "all:visits", measure: "count" })).toBe(4);
    expect(await ask({ from: "all:visits", measure: { sum: "pages" } })).toBe(10);
    expect(await ask({ from: "all:visits", measure: { share: { error: true } } })).toBe(50);
    expect(await ask({ from: "all:visits", measure: "count", by: ["from"] })).toEqual({ "google.com": 2, "Letter of December": 1, "instagram.com": 1 });
    expect(await ask({ from: "all:visits", measure: { p50: "stayed" }, where: [{ onePage: true }] })).toBe(9_000);
    expect(await ask({ from: "all:visits", measure: "count", where: [{ signedIn: true, country: "BE" }] })).toBe(1);
    expect(await ask({ from: "all:pages", measure: "count", by: ["browser"] })).toEqual({ "Safari 26": 7, "": 3 });
    expect(await ask({ from: "flow:buying", measure: "count", by: ["from", "reached"] })).toEqual({ "Letter of December paid": 1, "instagram.com basket": 1, "google.com product": 1 });
    expect(await ask({ from: "flow:buying", measure: "count", where: [{ country: "BE" }], by: ["device"] })).toEqual({ computer: 1 });
    // An hour with nobody is a zero, where the app was heard.
    const line = await ask({ from: "all:visits", measure: "count", over: "1h" });
    expect(line).toMatchObject({ shape: "time" });
    expect((line as { series: { points: { value: number | null }[] }[] }).series[0]!.points.reduce((sum, { value }) => sum + (value ?? 0), 0)).toBe(4);
  }, 20_000);

  test("in Explore, by the names that the menus of Web link to", async () => {
    const shown = (more: { show?: string; only?: Record<string, string>; by?: string }) => reading(seen, () => explore({ ...week, show: "visits", ...more }, by));
    const titles = await Promise.all(["visits", "visits.views", "visits.signedIn", "visits.onePage", "visits.time", "visits.failing"].map(async (show) => (await shown({ show })).title));
    expect(titles).toEqual(["Visits", "Views", "Signed in", "One page only", "Time there", "Share of visits that met an error"]);
    // How many of them there are, whatever the step of the chart says a rate is.
    const visits = async (only: Record<string, string>) => { const { ask: question, problem } = await shown({ only }); return problem?.says ?? ask(question); };
    expect(await visits({ country: "FR" })).toBe(2);
    expect(await visits({ page: "/basket" })).toBe(2);
    expect(await visits({ page: "/bask" })).toBe(0);
    expect(await visits({ browser: "" })).toBe(1);
    expect(await visits({ campaign: "Letter of December", device: "computer" })).toBe(1);
    expect(await ask((await shown({ show: "visits.failing", only: { from: "google.com" } })).ask)).toBe(50);
    const split = await shown({ by: "country" });
    expect([split.title, split.lines.map(({ label }) => label).toSorted(), split.problem]).toEqual(["Visits", ["BE", "FR", "No country"], null]);
    // A page is one of several of a visit: it narrows, and does not split.
    expect((await shown({ by: "page" })).split).toBeNull();
  }, 20_000);

  test("only a part of the loads is heard: how long, and one page only, are not known", async () => {
    await send(visit("part", 40 * DAY, [{ page: "/", ms: 9_000 }], { sample: "0.2" }));
    const then = { from: NOW - 41 * DAY, to: NOW - 39 * DAY };
    const said = await overview(then);
    expect([said.sample, said.flow, said.figures.onePage.value, said.figures.time.value, said.figures.visits.value, said.from.rows[0]!.done, said.pages.seen.rows[0]!.time]).toEqual([0.2, null, null, null, 1, null, null]);
    expect(await list(then)).toMatchObject({ sample: 0.2, end: null, counts: { all: 1, done: null } });
  }, 20_000);

  test("ten thousand pages, sixty sources, an address of 200 letters, two sites and a list in several parts", async () => {
    const long = `/${"collections-of-lamps/".repeat(12)}`.slice(0, 200);
    const at = 60 * DAY;
    await send([
      ...Array.from({ length: 2_500 }, (_, i) => visit(`v${i}`, at + (i % 1_000) * MINUTE, Array.from({ length: 4 }, (_, p) => ({ page: `/p/${i * 4 + p}`, ms: 1_000 })), { from: `site-${i % 60}.example` })).flat(),
      ...visit("both", at, [{ page: long, ms: 1_000 }]), ...visit("both", at, [{ page: "/app", ms: 2_000 }], {}, "app-web"),
    ]);
    const then = { from: NOW - at - DAY, to: NOW - at + DAY };
    const said = await overview(then);
    expect(said.pages.seen.rows).toHaveLength(100);
    expect(said.pages.seen.more).toBe(10_002 - 100);
    expect(said.pages.arrived.more).toBe(2_502 - 100);
    expect(said.from.rows).toHaveLength(50);
    expect(said.from.others).toMatchObject({ count: 11 });
    expect(said.from.rows.reduce((sum, { visits }) => sum + visits, said.from.others!.visits)).toBe(2_502);
    // A visit is to a site, so that the sites add up.
    expect([said.figures.visits.value, (await overview({ ...then, services: "app-web" })).figures.visits.value, (await overview({ ...then, services: "shop-web" })).figures.visits.value]).toEqual([2_502, 1, 2_501]);
    expect((await list({ ...then, services: "shop-web", q: "collections-of" })).rows[0]!.pages[0]!.page).toBe(long);
    const whole = await one("both~app-web", then);
    expect(whole.pages.map(({ service }) => service).toSorted()).toEqual(["app-web", "shop-web"]);
    // Page after page of the list, each one once.
    const found = new Set<string>();
    let after: string | undefined;
    for (let i = 0; i < 4; i++) { const part = await list({ ...then, ...(after && { after }) }); part.rows.forEach(({ id }) => found.add(id)); after = part.next!; expect(part.rows).toHaveLength(50); }
    expect(found.size).toBe(200);
  }, 60_000);
});
