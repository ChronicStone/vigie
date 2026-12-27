/** The browser part of @vigiejs/web in a real browser (BROWSER=webkit and BROWSER=firefox for the two others, LATE=1500 for the file that comes so late that all of it happens before), on a small app built with it: what leaves the page, and what never does. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { ENGINE, launch } from "./browser.ts";
import { build, type InlineConfig } from "vite";
import { changeTag } from "../../packages/web/build/server/tag.js";
import { type Options, vigie } from "../../packages/web/build/vite/index.js";

type Said = Record<string, unknown> & { operation?: string; span?: string };
const root = mkdtempSync(join(import.meta.dir, ".page-"));
let got: Said[] = [];
/** All that was sent, as text. The order in it is 7781: alone, as any four digits are now and then in the middle of a random id. */
let bodies = "";
let traces: (string | null)[] = [];
let dist = "";
/** How long the file that comes after the page is on its way. */
let lateBy = Number(process.env.LATE ?? 0);
/** After a deploy, the files of the build before are not there any more. */
let isDeployed: false | "gone" | "page" = false;
/** What whoever serves the pages does to them. */
let serves: { change?: (html: string) => string; policy?: string } = {};
const TYPES: Record<string, string> = { js: "text/javascript", html: "text/html" };
const server = Bun.serve({
  port: 0, hostname: "127.0.0.1",
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/v1/events") {
      const body = await request.text();
      bodies += body;
      got.push(...(JSON.parse(body) as Said[]));
      return Response.json({ accepted: 1 }, { headers: { "access-control-allow-origin": "*" } });
    }
    if (pathname.startsWith("/api/")) {
      traces.push(request.headers.get("traceparent"));
      await Bun.sleep(pathname.includes("slow") ? 700 : 20);
      return Response.json({ ok: true, app: request.headers.get("x-app") }, { status: pathname.includes("broken") ? 500 : 200 });
    }
    // What an app or its framework loads by itself.
    if (/^\/data\/|_payload\.json$|\.geo$/.test(pathname)) {
      await Bun.sleep(pathname.includes("slow") ? 700 : 20);
      return Response.json({}, { status: pathname.includes("broken") ? 500 : pathname.includes("gone") ? 404 : 200, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });
    }
    if (pathname === "/part.js") return new Response(`await fetch("data:,"); document.title = "Whole";`, { headers: { "content-type": "text/javascript" } });
    if (pathname === "/never.png") return new Promise<Response>(() => {});
    const name = pathname.split("/").at(-1)!;
    if (isDeployed && name.startsWith("late-")) return isDeployed === "gone" ? new Response("gone", { status: 404 }) : new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
    if (name.startsWith("vigie-")) await (lateBy === Infinity ? new Promise(() => {}) : Bun.sleep(lateBy));
    const file = Bun.file(join(dist, name.includes(".") ? pathname.replace(/^\/sub/, "") : "index.html"));
    if (!name.includes(".")) return new Response(serves.change?.(await file.text()) ?? file, { headers: { "content-type": "text/html", ...(serves.policy && { "content-security-policy": serves.policy }) } });
    return (await file.exists()) ? new Response(file, { headers: { "content-type": TYPES[name.split(".").at(-1)!] ?? "text/html" } }) : new Response("no", { status: 404 });
  },
});
const origin = `http://localhost:${server.port}`;
let browser: Browser;

const APP = `
const show = (html) => { document.querySelector("main").innerHTML = html; };
const on = (id, run) => document.addEventListener("click", (event) => event.target.closest("#" + id) && run());
show('<h1>Basket</h1><input id="coupon"><button id="pay" data-testid="pay">Pay 42.50</button><button id="dead">Compare</button><button id="slow">Refresh</button><button id="throw">Break</button><button id="reject">Reject</button><button id="more">More</button><a id="order" href="/orders/7781?email=lea@acme.example">Order of Lea</a><p id="p">0</p>');
let n = 0;
const count = () => { document.querySelector("#p").textContent = String(++n); };
on("pay", () => fetch("/api/orders/7781/pay?card=4242", { method: "POST", body: JSON.stringify({ card: "4242424242424242" }) }).then(count));
on("slow", () => fetch("/api/slow").then(count));
on("throw", () => { throw new TypeError("No total in https://shop.example/orders?email=lea@acme.example"); });
on("reject", () => { Promise.reject({ customer: "Lea" }); });
on("more", () => import("./late.js"));
on("order", () => { event.preventDefault(); history.pushState({}, "", "/orders/7781?email=lea@acme.example"); show("<h1>Order</h1>"); fetch("/api/broken/7781"); });
`;

async function builtWith(options: Options, more: InlineConfig = {}) {
  dist = join(root, `dist-${Bun.randomUUIDv7()}`);
  await build({ root, configFile: false, logLevel: "silent", build: { outDir: dist, minify: false }, plugins: [vigie({ url: origin, maps: false, ...options })], ...more });
}
/** Opens the app, does something, leaves, and gives what was said. */
async function visit(act: (page: Page) => Promise<void>, about: BrowserContextOptions & { before?: () => void; query?: string; referer?: string; /** While the page still loads, so that what it asks for is of its load. */ atOnce?: boolean } = {}) {
  const { atOnce, before, query = "email=lea@acme.example", referer, ...options } = about;
  [got, bodies, traces, isDeployed] = [[], "", [], false];
  const context = await browser.newContext(options);
  const page = await context.newPage();
  if (before) await page.addInitScript(before);
  await page.goto(`${origin}/basket?${query}#top`, { referer });
  await page.waitForTimeout(100);
  if (!lateBy && !atOnce) await bring(page);
  await act(page);
  if (lateBy !== Infinity) await bring(page);
  await page.goto("about:blank");
  await Bun.sleep(300);
  if (process.env.SHOW) console.log(JSON.stringify(got, null, 1));
  await context.close();
  return got;
}
/** What comes once the page is there has come, or this page is not followed. */
const isThere = (page: Page) => page.waitForFunction(() => {
  const said = (globalThis as { [name: symbol]: unknown[] | undefined })[Symbol.for("vigie.page")];
  return !said || Object.hasOwn(said, "push") && !said.length;
}, undefined, { timeout: 8_000 });
/** The same without the wait for a silence: the page hears a key, which nobody pressed. */
async function bring(page: Page) {
  await page.evaluate(() => void dispatchEvent(new Event("keydown")));
  await isThere(page);
}
const said = (operation: string) => got.filter((one) => one.operation === operation);
const press = (page: Page, id: string) => page.click(`#${id}`);

beforeAll(async () => {
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "package.json"), '{ "name": "shop", "version": "1.0.0", "type": "module" }');
  writeFileSync(join(root, "index.html"), '<!doctype html><html><head><title>Shop</title></head><body><nav><a href="/basket">Basket</a></nav><main></main><script type="module" src="/src/main.js"></script></body></html>');
  writeFileSync(join(root, "src/main.js"), APP);
  writeFileSync(join(root, "src/late.js"), "document.title = 'More';");
  browser = await launch();
  await builtWith({});
}, 60_000);
afterAll(async () => {
  await browser?.close();
  void server.stop(true);
  await Bun.$`rm -rf ${root}`;
});

test("a view, what was pressed in it, and one trace from the button to the server", async () => {
  let seesMoves = false;
  await visit(async (page) => {
    seesMoves = await page.evaluate(() => PerformanceObserver.supportedEntryTypes.includes("layout-shift"));
    await press(page, "pay");
    await page.waitForTimeout(1_200);
    await press(page, "order");
    await page.waitForTimeout(200);
  });
  const [basket, order] = said("page.viewed");
  // A browser keeps when the largest was painted, and forgets which it was once that is gone.
  expect(basket).toMatchObject({ service: "shop", "route.pattern": "/basket", "page.how": "load", "page.device": "computer", "page.rendered": "browser", ...(!lateBy && { "vitals.lcpElement": "main > h1" }), "page.clicks": [{ name: 'button "Pay #.#"', testId: "pay" }, { name: "link to /orders/:id" }] });
  // One that cannot see a move does not say that nothing moved.
  expect("vitals.cls" in basket!).toBe(seesMoves);
  expect(basket).not.toHaveProperty("calls.count");
  expect(order).toMatchObject({ "route.pattern": "/orders/:id", "page.how": "navigation", "page.from": "/basket", "calls.failed": 1 });
  const click = got.find(({ span }) => span?.startsWith("click"))!;
  const call = got.find(({ span }) => span === "POST /api/orders/:id/pay")!;
  expect(call).toMatchObject({ kind: "client", trace_id: click.trace_id, parent_id: click.span_id, "http.response.status_code": 200 });
  // The site is no provider of its own page.
  expect(call).not.toHaveProperty("server.address");
  // The press says which trace it began, and one that called nothing says none.
  const clicks = basket!["page.clicks"] as { trace?: string }[];
  expect(clicks.map(({ trace }) => trace)).toEqual([String(click.trace_id), undefined]);
  expect(traces[0]).toBe(`00-${String(call.trace_id)}-${String(call.span_id)}-01`);
  expect(Number(call.time)).toBeGreaterThan(Date.now() - 60_000);
}, 20_000);

test("what happened before the file was there is said as if it had been: errors, presses, calls and their traces, and another page", async () => {
  lateBy = 2_500;
  try {
    await visit(async (page) => {
      await press(page, "pay");
      await page.waitForTimeout(1_100);
      await press(page, "throw");
      await press(page, "reject");
      await page.evaluate(() => console.error("Saved badly", new RangeError("No stock")));
      await press(page, "order");
      await page.waitForTimeout(100);
      expect(got).toEqual([]);
    });
  } finally {
    lateBy = 0;
  }
  const [basket, order] = said("page.viewed");
  expect(said("page.viewed")).toHaveLength(2);
  // Of buttons that are gone since, with the page they were on.
  expect(basket).toMatchObject({ "route.pattern": "/basket", "page.how": "load", "page.clicks": [{ name: 'button "Pay #.#"' }, { name: 'button "Break"' }, { name: 'button "Reject"' }, { name: "link to /orders/:id" }] });
  expect(order).toMatchObject({ "route.pattern": "/orders/:id", "page.how": "navigation", "page.from": "/basket", "calls.failed": 1 });
  // They were over long before the file came.
  expect(basket!["page.stayedMs"]).toBeWithin(1_100, 2_400);
  expect((order!.time as number) - (basket!.time as number)).toBeWithin(1_100, 2_400);
  // The trace that the server was given is the one that is sent, with the press before it.
  const [paid, refused] = got.filter(({ kind }) => kind === "client");
  expect(traces).toEqual([paid, refused].map((one) => `00-${one!.trace_id}-${one!.span_id}-01`));
  expect(got.find(({ span_id }) => span_id === paid!.parent_id)).toMatchObject({ span: expect.stringMatching(/^click /), trace_id: paid!.trace_id });
  expect(refused!.trace_id).toBe(order!.trace_id!);
  expect(said("page.failed").map(({ error, "route.pattern": where }) => [(error as { name: string }).name, where]).toSorted()).toEqual([["Error", "/basket"], ["RangeError", "/basket"], ["TypeError", "/basket"]]);
  expect(String(said("page.failed")[0]!.breadcrumbs)).toContain("/api/orders/:id/pay");
  expect(bodies).not.toMatch(/lea@|\bLea\b|4242424242|acme/);
}, 20_000);

/** The file is on its way for so long, while this goes on. */
async function late<Out>(by: number, run: () => Promise<Out>) {
  lateBy = by;
  try {
    return await run();
  } finally {
    lateBy = 0;
  }
}
/** They look at another tab, or come back. */
const look = (page: Page, away: boolean) => page.evaluate((away) => {
  if (away) Object.defineProperty(document, "hidden", { value: true, configurable: true });
  else delete (document as { hidden?: boolean }).hidden;
  document.dispatchEvent(new Event("visibilitychange", { bubbles: true }));
}, away);
const breaks = async (page: Page) => {
  await press(page, "throw");
  await page.evaluate(() => fetch("/api/broken/7781"));
  await page.waitForTimeout(100);
};
const FROM = { query: "email=lea@acme.example&utm_source=letter", referer: "https://www.pinterest.com/pin/7781" };

test("a button of a row that is gone before the file is there never leaves with its text", async () => {
  await late(1_500, () => visit(async (page) => {
    await page.evaluate(() => document.querySelector("main")!.insertAdjacentHTML("beforeend", '<table><tr><td><button id="row">Pay Lea</button></td></tr></table><button id="plain">Pay all</button>'));
    await press(page, "row");
    await press(page, "plain");
    await page.evaluate(() => document.querySelectorAll("#row,#plain").forEach((one) => one.remove()));
  }));
  expect((said("page.viewed")[0]!["page.clicks"] as { name: string }[]).map(({ name }) => name)).toEqual(['button "Pay all"']);
  expect(bodies).not.toMatch(/\bLea\b/);
}, 20_000);

test("someone who leaves before the file is there is counted once, with where they came from, what broke and the figures of the load", async () => {
  await visit(breaks, FROM);
  const [whole] = said("page.viewed");
  const [broke] = said("page.failed");
  await late(Infinity, () => visit(breaks, FROM));
  expect(said("page.viewed")).toHaveLength(1);
  const [view] = said("page.viewed");
  const same = ["service", "release", "environment", "route.pattern", "page.how", "page.referrer", "page.source", "page.device", "page.language", "page.zone", "calls.broken"];
  expect(Object.fromEntries(same.map((name) => [name, view![name]]))).toEqual(Object.fromEntries(same.map((name) => [name, whole![name]])));
  for (const name of ["vitals.ttfb", "vitals.fcp", "vitals.lcp"].filter((name) => whole![name] !== undefined)) expect([name, view![name]]).toEqual([name, expect.any(Number)]);
  expect(view!["page.stayedMs"]).toBeWithin(150, 3_000);
  // The same places in the code, by which Vigie knows a problem. Its words stay here: what hides a name in them has not come.
  expect(said("page.failed")).toHaveLength(1);
  const { stack, ...error } = said("page.failed")[0]!.error as { stack: string };
  expect(error).toEqual({ name: "TypeError", message: "TypeError" } as never);
  const places = (stack: string) => stack.split("\n").filter((line) => line.includes("http://localhost")).map((line) => line.replace(/index-[\w-]+/g, "").trim());
  expect(places(stack)).toEqual(places((broke!.error as { stack: string }).stack));
  expect(bodies).not.toMatch(/No total/);
  expect(said("page.failed")[0]!["page.view"]).toBe(view!["page.view"]!);
  expect(bodies).not.toMatch(/lea@|\bLea\b|(?<![\da-f.])7781(?![\da-f])|acme/);
}, 20_000);

test("who comes back finds the file there: the same view, and nothing twice", async () => {
  await late(1_200, () => visit(async (page) => {
    await breaks(page);
    await look(page, true);
    await look(page, false);
    await isThere(page);
    expect(said("page.viewed")).toHaveLength(1);
    await press(page, "reject");
    await page.waitForTimeout(100);
  }));
  expect(said("page.viewed")).toHaveLength(1);
  expect(said("page.failed").map(({ error }) => (error as { name: string }).name)).toEqual(["TypeError", "Error"]);
  expect(new Set([...said("page.viewed"), ...said("page.failed"), ...said("page.resumed")].map((one) => one["page.view"])).size).toBe(1);
}, 20_000);

test("who leaves early has the same rights: consent, a refusal, the share of the visits, and a page that stays out", async () => {
  const askedNot = () => Object.defineProperty(navigator, "globalPrivacyControl", { value: true });
  await late(Infinity, async () => {
    expect(await visit(breaks, { before: askedNot })).toEqual([]);
    await builtWith({ consent: "ask" });
    expect(await visit(breaks)).toEqual([]);
    const says = (yes: boolean) => async (page: Page) => {
      await page.evaluate((yes) => (globalThis as unknown as { vigie: { consent(yes: boolean): void } }).vigie.consent(yes), yes);
      await breaks(page);
    };
    expect(await visit(says(false))).toEqual([]);
    expect((await visit(says(true))).map(({ operation }) => operation)).toEqual(["page.viewed", "page.failed"]);
    // Problems are always sent.
    await builtWith({ sample: 0 });
    expect((await visit(breaks)).map(({ operation }) => operation)).toEqual(["page.failed"]);
    await builtWith({ off: ["errors"] });
    expect((await visit(breaks)).map(({ operation }) => operation)).toEqual(["page.viewed"]);
    // Its router says which page stays out, and until then nothing is said of any.
    await site({});
    expect((await visit((page) => go(page, "act"))).map((one) => one["route.pattern"])).toEqual(["/:slug(.*)*"]);
    await visit((page) => go(page, "guide", "exam", "act"));
    expect(bodies).not.toMatch(/exam|(?<![\da-f.])7781(?![\da-f])/);
    // Of the pages after the first, nobody knows before the file is there.
    expect(said("page.viewed").map((one) => one["route.pattern"])).toEqual(["/:slug(.*)*"]);
    await site({ addresses: "public" });
    expect((await visit((page) => go(page, "act"))).map((one) => one["route.pattern"])).toEqual(["/basket"]);
  });
  await builtWith({});
}, 60_000);

test("an app whose own file is gone: whoever leaves is counted, and the problem is said", async () => {
  const js = new Bun.Glob("assets/index-*.js").scanSync(dist).next().value as string;
  await Bun.$`mv ${join(dist, js)} ${join(dist, "away")}`;
  try {
    await late(Infinity, () => visit(async () => {}));
    expect(got.map(({ operation, message }) => [operation, message])).toEqual([["page.viewed", undefined], ["page.asset_failed", "FileNotLoaded"]]);
    await visit((page) => page.waitForTimeout(1_800));
    expect(said("page.viewed")).toHaveLength(1);
    // One build in fourteen has a code without a digit, which reads as a word: it stays.
    expect(said("page.asset_failed")).toMatchObject([{ "asset.name": expect.stringMatching(/^\/assets\/index(-[a-z]{8})?\.js$/), "asset.kind": "script" }]);
  } finally {
    await Bun.$`mv ${join(dist, "away")} ${join(dist, js)}`;
  }
}, 20_000);

test("a page that never ends to load does not make the first press wait", async () => {
  await opened(async ({ page, files }) => {
    await page.waitForTimeout(1_500);
    expect(files).toEqual([]);
    await Promise.all([page.waitForRequest(/vigie-/, { timeout: 3_500 }), press(page, "dead")]);
  }, { before: (page) => page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.body.append(Object.assign(new Image(), { src: "/never.png" })))) });
}, 20_000);

test("the figures are those of who watched from the start, whenever the file comes", async () => {
  // What the browser says to an observer that is there first.
  const watches = () => {
    const seen = { lcp: 0, fcp: 0, cls: 0, inp: 0 };
    Object.assign(globalThis, { seen });
    const on = (type: string, each: (entry: PerformanceEntry & { value: number; interactionId: number }) => void) => { try { new PerformanceObserver((list) => list.getEntries().forEach((entry) => each(entry as never))).observe({ type, buffered: true, durationThreshold: 16 } as never); } catch {} };
    on("largest-contentful-paint", ({ startTime }) => void (seen.lcp = startTime));
    on("paint", ({ name, startTime }) => void (name === "first-contentful-paint" && (seen.fcp = startTime)));
    on("layout-shift", ({ value }) => void (seen.cls += value));
    on("event", ({ interactionId, duration }) => void (interactionId && (seen.inp = Math.max(seen.inp, duration))));
  };
  for (const by of [0, 2_000]) {
    let seen: Record<string, number> = {};
    await late(by, () => visit(async (page) => {
      await page.evaluate(async () => {
        const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
        await wait(200);
        document.body.prepend(Object.assign(document.createElement("div"), { style: "height:120px" }));
        await wait(200);
        document.querySelector("main")!.insertAdjacentHTML("beforeend", `<p style="font-size:60px">${"A long text that is the largest thing here. ".repeat(12)}</p>`);
        document.querySelector("#dead")!.addEventListener("click", () => { for (const end = performance.now() + 130; performance.now() < end; ); });
        await wait(200);
      });
      await press(page, "dead");
      await page.waitForTimeout(500);
      seen = await page.evaluate(() => (globalThis as unknown as { seen: Record<string, number> }).seen);
    }, { before: watches }));
    const [view] = said("page.viewed");
    for (const name of ["lcp", "fcp"].filter((name) => seen[name])) expect(view![`vitals.${name}`]).toBeCloseTo(seen[name]!, 0);
    if (seen.cls) expect(view!["vitals.cls"]).toBeCloseTo(seen.cls, 3);
    if (seen.inp) expect(view!["vitals.inp"]).toBe(seen.inp);
    if (ENGINE === "chrome") expect(Object.values(seen).every(Boolean)).toBe(true);
  }
}, 20_000);

test("the file is asked for once the page is loaded, and nothing of the page waits for it", async () => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.route("**/slow.png", async (route) => { await Bun.sleep(600); await route.fulfill({ status: 200, contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAAAAACw=", "base64") }); });
  const asked: string[] = [];
  page.on("request", (request) => void asked.push(new URL(request.url()).pathname));
  await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.body.append(Object.assign(new Image(), { src: "/slow.png" }))));
  await page.goto(`${origin}/basket`, { waitUntil: "load" });
  expect(asked.filter((path) => path.includes("vigie-"))).toEqual([]);
  await isThere(page);
  const { loaded, began } = await page.evaluate(() => ({ loaded: (performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming).loadEventEnd, began: performance.getEntriesByType("resource").find(({ name }) => name.includes("/vigie-"))!.startTime }));
  expect(loaded).toBeGreaterThan(550);
  expect(began).toBeGreaterThanOrEqual(loaded);
  // An app that asks for its largest picture by itself, long after `load`: the page is there when that is.
  const other = await context.newPage();
  await other.route("**/slow.png", async (route) => { await Bun.sleep(800); await route.fulfill({ status: 200, contentType: "image/gif", body: Buffer.from("R0lGODlhAQABAAAAACw=", "base64") }); });
  await other.addInitScript(() => addEventListener("load", () => setTimeout(() => document.body.append(Object.assign(new Image(), { src: "/slow.png" })), 700)));
  await other.goto(`${origin}/basket`, { waitUntil: "load" });
  await isThere(other);
  const ends = await other.evaluate(() => { const find = (name: string) => performance.getEntriesByType("resource").find((one) => one.name.includes(name)) as PerformanceResourceTiming; return { picture: find("slow.png").responseEnd, file: find("/vigie-").startTime }; });
  expect(ends.file).toBeGreaterThanOrEqual(ends.picture);
  await context.close();
  await Bun.sleep(300);
}, 20_000);

test("whoever serves the page may change its tag, or take it away: the page goes by that, and never by the build", async () => {
  const asked: string[] = [];
  const act = async (page: Page) => {
    page.on("request", (request) => void asked.push(request.url()));
    await breaks(page);
    await page.waitForTimeout(1_500);
  };
  try {
    serves = { change: (html) => changeTag(html, (options) => ({ ...options, environment: "staging", release: "r2" })) };
    await visit(act);
    expect(got.length).toBeGreaterThan(2);
    expect(new Set(got.map((one) => `${one.environment} ${one.release}`))).toEqual(new Set(["staging r2"]));
    serves = { change: (html) => changeTag(html, () => undefined) };
    asked.length = 0;
    expect(await visit(act)).toEqual([]);
    expect(asked.filter((url) => /vigie|v1\/events/.test(url))).toEqual([]);
    // Its calls work, with no trace that nobody would follow.
    expect(traces).toEqual([null]);
  } finally {
    serves = {};
  }
}, 20_000);

/** A page of its own, with what the app hears of what goes wrong in it, and what it asked for. */
async function opened(act: (about: { page: Page; wrong: () => Promise<string[]>; files: string[] }) => Promise<void>, { path = "/basket", before, blocked }: { path?: string; before?: (page: Page) => Promise<unknown>; blocked?: boolean } = {}) {
  got = [];
  bodies = "";
  const context = await browser.newContext();
  const page = await context.newPage();
  const files: string[] = [];
  page.on("request", (request) => void (/vigie-/.test(request.url()) && files.push(new URL(request.url()).pathname)));
  if (blocked) await page.route(/vigie-/, (route) => route.abort());
  await page.addInitScript(() => {
    const wrong: string[] = [];
    Object.assign(globalThis, { wrong });
    addEventListener("error", (event) => event.target === globalThis as never && wrong.push((event as ErrorEvent).message));
    addEventListener("unhandledrejection", (event) => wrong.push(String((event as Event & { reason?: unknown }).reason)));
  });
  await before?.(page);
  await page.goto(origin + path, { waitUntil: "domcontentloaded" });
  try {
    await act({ page, files, wrong: () => page.evaluate(() => (globalThis as unknown as { wrong: string[] }).wrong) });
  } finally {
    await context.close();
    // What it said as it closed is not of the next one.
    await Bun.sleep(200);
  }
}
const isTold = async (operation: string) => {
  for (let i = 0; i < 40 && !said(operation).length; i++) await Bun.sleep(50);
  return said(operation);
};
type Kept = { wrong: object[]; isOver?: boolean };
const kept = (page: Page) => page.evaluate(() => {
  const { wrong, isOver } = (document.getElementById("vigie") as unknown as { left: Kept }).left;
  return { many: wrong.length, elements: wrong.filter((one) => Object.values(one).some((value) => value instanceof Node)).length, isOver };
});

test("with a relative address, the file is found wherever the router is by then", async () => {
  await builtWith({}, { base: "./" });
  try {
    await opened(async ({ page, files }) => {
      await page.evaluate(() => history.replaceState({}, "", "/sub/orders/list"));
      await page.waitForFunction(() => (document.getElementById("vigie") as unknown as { left: Kept }).left.isOver, undefined, { timeout: 5_000 });
      expect(files).toEqual([expect.stringMatching(/^\/sub\/assets\/vigie-/)]);
    }, { path: "/sub/" });
  } finally {
    await builtWith({});
  }
}, 20_000);

test("a script without an address that fails, or a browser that lacks something: whoever leaves early is counted, and the app hears nothing", async () => {
  serves = { change: (html) => html.replace("</body>", '<script type="module">import "/gone-1.js";</script></body>') };
  try {
    await late(Infinity, () => opened(async ({ page, wrong }) => {
      await page.waitForTimeout(300);
      await look(page, true);
      expect(await isTold("page.viewed")).toHaveLength(1);
      expect(said("page.asset_failed")).toMatchObject([{ message: "FileNotLoaded" }]);
      expect(said("page.asset_failed")[0]).not.toHaveProperty("asset.name");
      expect(await wrong()).toEqual([]);
    }));
    await late(Infinity, () => opened(async ({ page, wrong }) => {
      await page.evaluate(() => Object.assign(Intl, { DateTimeFormat: undefined }));
      await look(page, true);
      expect(await wrong()).toEqual([]);
    }));
  } finally {
    serves = {};
  }
}, 20_000);

test("Vigie is away while someone leaves: the app hears nothing of it", async () => {
  await builtWith({ url: "http://127.0.0.1:9" });
  try {
    await late(Infinity, () => opened(async ({ page, wrong }) => {
      await look(page, true);
      await page.waitForTimeout(700);
      expect(await wrong()).toEqual([]);
    }));
  } finally {
    await builtWith({});
  }
}, 20_000);

test("a file that is blocked is asked for twice, and no more", async () => {
  await opened(async ({ page, files }) => {
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("a");
      await page.waitForTimeout(40);
    }
    // Each asks once the browser has nothing else to do, or after three seconds.
    await page.waitForTimeout(3_300);
    expect(files).toHaveLength(2);
    expect(await page.evaluate(() => document.head.querySelectorAll('script[src*="vigie-"]').length)).toBeLessThan(2);
    await look(page, true);
    expect(await isTold("page.viewed")).toHaveLength(1);
  }, { blocked: true });
}, 20_000);

test("of what goes wrong only a few are held, no element among them, and none once the file is there", async () => {
  const goWrong = (page: Page) => page.evaluate(async () => {
    for (let i = 0; i < 30; i++) {
      const [picture, script] = [new Image(), Object.assign(document.createElement("script"), { type: "module" })];
      for (const one of [picture, script]) {
        document.body.append(one);
        one.dispatchEvent(new Event("error"));
        one.remove();
      }
      console.error(new Error(`n ${i}`));
    }
  });
  await late(1_200, () => opened(async ({ page }) => {
    await goWrong(page);
    expect(await kept(page)).toMatchObject({ many: 9, elements: 0 });
    await page.waitForFunction(() => (document.getElementById("vigie") as unknown as { left: Kept }).left.isOver, undefined, { timeout: 5_000 });
    await goWrong(page);
    expect(await kept(page)).toEqual({ many: 0, elements: 0, isOver: true });
  }));
}, 20_000);

test("the address of a page in a stack stays there, when someone leaves early", async () => {
  await late(Infinity, () => opened(async ({ page }) => {
    await page.evaluate(() => {
      const error = new Error("x");
      error.stack = "Error: x\n    at https://shop.example/reset?token=SECRET:3:1\n    at https://shop.example/a.js:1:2";
      setTimeout(() => { throw error; });
    });
    await page.waitForTimeout(100);
    await look(page, true);
    const [{ error }] = (await isTold("page.failed")) as [{ error: { stack: string } }];
    expect(error.stack).toContain("https://shop.example/a.js:1:2");
    expect(bodies).not.toContain("SECRET");
  }));
}, 20_000);

test("headers that can be read only once reach who they are for", async () => {
  await opened(async ({ page }) => {
    const answers = await page.evaluate(async () => {
      const ask = async (headers: unknown) => ((await (await fetch("/api/orders", { headers: headers as HeadersInit })).json()) as { app: string | null }).app;
      return [await ask(new Map([["x-app", "1"]]).entries()), await ask(new Headers({ "x-app": "2" }).entries()), await ask(new Map([["x-app", "3"], ["traceparent", "00-1-1-01"]]).entries()), await ask(new Map([["x-app", "4"]]))];
    });
    expect(answers).toEqual(["1", "2", "3", "4"]);
  });
}, 20_000);

test("while the app imports a script that takes two seconds, the file is not asked for, and whoever leaves meanwhile is counted", async () => {
  const lateScript = (part: Promise<void>) => async (page: Page) => {
    await page.clock.install();
    await page.route(/part\.js/, (route) => part.then(() => route.continue()));
    await page.addInitScript(() => addEventListener("load", () => void import(String("/part.js"))));
  };
  const part = Promise.withResolvers<void>();
  await opened(async ({ page, files }) => {
    await page.waitForLoadState("load");
    await page.clock.runFor(2_000);
    expect(files).toEqual([]);
    part.resolve();
    await page.waitForFunction(() => document.title === "Whole");
    // It came: the silence begins again.
    await page.waitForTimeout(100);
    await page.clock.runFor(2_000);
    expect(files).toEqual([]);
    const asked = page.waitForRequest(/vigie-/, { timeout: 5_000 });
    await page.clock.runFor(2_000);
    await asked;
  }, { before: lateScript(part.promise) });
  const never = lateScript(new Promise(() => {}));
  await opened(async ({ page }) => {
    await page.waitForLoadState("load");
    await page.evaluate(() => void setTimeout(() => { throw new TypeError("No total"); }));
    await page.clock.runFor(2_000);
    await look(page, true);
    expect(await isTold("page.viewed")).toHaveLength(1);
    expect(said("page.failed")).toMatchObject([{ message: "TypeError" }]);
  }, { before: never });
  await opened(async ({ page, files }) => {
    await page.waitForLoadState("load");
    await page.clock.runFor(500);
    expect(files).toEqual([]);
    const asked = page.waitForRequest(/vigie-/, { timeout: 5_000 });
    await page.keyboard.press("a");
    await page.clock.runFor(100);
    await asked;
  }, { before: never });
}, 40_000);

test("while a large picture is on its way the file is not asked for, up to 30 s, and whoever leaves before is counted", async () => {
  const picture = Promise.withResolvers<void>();
  const slowly = async (page: Page) => {
    await page.clock.install();
    await page.route(/large\.png/, async (route) => {
      await picture.promise;
      await route.abort();
    });
    await page.addInitScript(() => addEventListener("DOMContentLoaded", () => document.body.append(Object.assign(new Image(), { src: "/large.png" }))));
  };
  await opened(async ({ page, files }) => {
    await page.evaluate(() => void setTimeout(() => { throw new TypeError("No total"); }));
    await page.clock.runFor(12_000);
    expect(files).toEqual([]);
    await look(page, true);
    expect((await isTold("page.viewed"))[0]!["page.stayedMs"]).toBeWithin(12_000, 14_000);
    expect(said("page.failed")).toMatchObject([{ message: "TypeError" }]);
  }, { before: slowly });
  await opened(async ({ page, files }) => {
    await page.clock.runFor(27_000);
    expect(files).toEqual([]);
    const asked = page.waitForRequest(/vigie-/, { timeout: 5_000 });
    await page.clock.runFor(4_000);
    await asked;
  }, { before: slowly });
  await opened(async ({ page, files }) => {
    await page.clock.runFor(12_000);
    expect(files).toEqual([]);
    const loaded = page.waitForLoadState("load");
    picture.resolve();
    await loaded;
    const asked = page.waitForRequest(/vigie-/, { timeout: 5_000 });
    await page.clock.runFor(2_000);
    await asked;
  }, { before: slowly });
}, 40_000);

/** An API on another site, that lets the trace in. */
function openFar() {
  const asked: string[] = [];
  const given: Record<string, string | null> = {};
  const far = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    async fetch(request) {
      const { pathname } = new URL(request.url);
      const allow = { "access-control-allow-origin": "*", "access-control-allow-methods": "*", "access-control-allow-headers": request.headers.get("access-control-request-headers") ?? "" };
      if (request.method === "OPTIONS") return asked.push(pathname), new Response(null, { status: 204, headers: allow });
      given[pathname] = request.headers.get("traceparent");
      await Bun.sleep(pathname.includes("slow") ? 1_600 : 5);
      return Response.json({}, { headers: allow });
    },
  });
  return { far, asked, given, url: `http://127.0.0.1:${far.port}` };
}
/** Each way to call it, by a path that says whether a browser asks first by itself. */
const callFar = (page: Page, far: string) => page.evaluate(async (far) => {
  const json = "application/json";
  const old = (path: string, method = "GET", headers: [string, string][] = [], body?: XMLHttpRequestBodyInit) => new Promise((done) => {
    const request = new XMLHttpRequest();
    request.open(method, far + path);
    for (const [name, value] of headers) request.setRequestHeader(name, value);
    request.addEventListener("loadend", done);
    request.send(body);
  });
  await Promise.all([
    fetch(`${far}/plain/address`), fetch(new URL(`${far}/plain/url`)), fetch(`${far}/plain/head`, { method: "head" }), fetch(`${far}/plain/credentials`, { credentials: "same-origin" }),
    fetch(new Request(`${far}/plain/request`, { headers: { accept: json } })),
    fetch(`${far}/plain/object`, { headers: { Accept: json, "Accept-Language": "fr" } }), fetch(`${far}/plain/headers`, { headers: new Headers({ accept: json }) }), fetch(`${far}/plain/list`, { headers: [["accept", json]] }),
    // What no page may set, and the browser leaves out.
    fetch(`${far}/plain/forbidden`, { headers: { "Accept-Encoding": "gzip" } }),
    fetch(`${far}/plain/text`, { method: "POST", body: "{}" }), fetch(`${far}/plain/typed`, { method: "POST", body: "{}", headers: { "Content-Type": "text/plain; charset=UTF-8" } }),
    fetch(`${far}/plain/form`, { method: "POST", body: new FormData() }), fetch(`${far}/plain/fields`, { method: "POST", body: new URLSearchParams({ a: "1" }) }),
    fetch(new Request(`${far}/plain/request-form`, { method: "POST", body: new URLSearchParams({ a: "1" }) })),
    old("/plain/old"), old("/plain/old-accept", "GET", [["Accept", json]]), old("/plain/old-text", "POST", [], "{}"),
    fetch(`${far}/asks/object`, { headers: { Authorization: "Bearer a" } }), fetch(`${far}/asks/headers`, { headers: new Headers({ "X-Shop": "1" }) }), fetch(`${far}/asks/list`, { headers: [["X-Shop", "1"]] }),
    fetch(new Request(`${far}/asks/request`, { headers: { "X-Shop": "1" } })), fetch(new Request(`${far}/asks/request-init`), { headers: { "X-Shop": "1" } }),
    fetch(`${far}/asks/json`, { method: "POST", body: "{}", headers: { "content-type": json } }), fetch(`${far}/asks/blob`, { method: "POST", body: new Blob(["{}"], { type: json }) }),
    fetch(`${far}/asks/put`, { method: "PUT", body: "{}" }), fetch(new Request(`${far}/asks/delete`, { method: "DELETE" })),
    old("/asks/old", "GET", [["X-Shop", "1"]]), old("/asks/old-json", "POST", [["Content-Type", json]], "{}"), old("/asks/old-put", "PUT", [], "{}"),
    fetch("/api/orders"),
  ]);
}, far);

test("while the page loads, no call to another site asks for permission because of Vigie, and each is still said", async () => {
  const { far, url, asked, given } = openFar();
  try {
    await builtWith({ origins: [url] });
    // Without Vigie: what this browser asks by itself.
    serves = { change: (html) => changeTag(html, () => undefined) };
    await visit((page) => callFar(page, url), { atOnce: true });
    const alone = asked.splice(0).toSorted();
    expect(alone).toEqual(Object.keys(given).filter((path) => path.startsWith("/asks/")).toSorted());
    serves = {};
    await visit((page) => callFar(page, url), { atOnce: true });
    expect(asked.splice(0).toSorted()).toEqual(alone);
    const calls = got.filter(({ kind }) => kind === "client");
    expect(calls).toHaveLength(Object.keys(given).length + 1);
    const sent = new Set(calls.map((one) => `00-${one.trace_id}-${one.span_id}-01`));
    for (const [path, trace] of Object.entries(given)) expect({ path, isLinked: trace !== null && sent.has(trace) }).toEqual({ path, isLinked: path.startsWith("/asks/") });
    // Nobody is asked about a call to the site itself.
    expect(sent.has(traces[0]!)).toBe(true);
  } finally {
    serves = {};
    void far.stop(true);
    await builtWith({});
  }
}, 30_000);

test("once the page is there, or they press something, a call to another site is linked again", async () => {
  const { far, url, asked, given } = openFar();
  try {
    await builtWith({ origins: [url] });
    await visit(async (page) => {
      // An app that opens once this has answered, long after `load`: the page is not there before.
      await page.evaluate(async (far) => {
        await fetch(`${far}/slow`);
        await fetch(`${far}/then`);
      }, url);
      expect(asked).toEqual([]);
      await isThere(page);
      await page.evaluate((far) => fetch(`${far}/after`), url);
    }, { atOnce: true });
    expect(given).toEqual({ "/slow": null, "/then": null, "/after": expect.any(String) });
    expect(asked.splice(0)).toEqual(["/after"]);
    await visit(async (page) => {
      await page.evaluate((far) => document.querySelector("#dead")!.addEventListener("click", () => void fetch(`${far}/pressed`)), url);
      await press(page, "dead");
      await page.waitForTimeout(100);
    }, { atOnce: true });
    expect(given["/pressed"]).toEqual(expect.any(String));
  } finally {
    void far.stop(true);
    await builtWith({});
  }
}, 30_000);

test("a page that allows its scripts by name: with a nonce, from its own files only, and one that refuses what is in the HTML", async () => {
  const act = async (page: Page) => {
    await press(page, "throw");
    await page.waitForTimeout(100);
  };
  const operations = () => got.map(({ operation }) => operation).filter(Boolean).toSorted();
  const SENDS = "connect-src 'self'; script-src";
  try {
    serves = { policy: `${SENDS} 'self' 'nonce-n1'` };
    await builtWith({}, { html: { cspNonce: "n1" } });
    await visit(act);
    expect(operations()).toEqual(["page.failed", "page.viewed"]);
    serves = { policy: `${SENDS} 'self'` };
    await builtWith({ inline: false });
    await visit(act);
    expect(operations()).toEqual(["page.failed", "page.viewed"]);
    // Left early, it is counted as any other.
    await late(Infinity, () => visit(act));
    expect(operations()).toEqual(["page.failed", "page.viewed"]);
    // Refused, it says nothing and the app is as without it.
    await builtWith({});
    await visit(async (page) => {
      await press(page, "pay");
      await page.waitForFunction(() => document.querySelector("#p")!.textContent === "1");
    });
    expect(got).toEqual([]);
  } finally {
    serves = {};
    await builtWith({});
  }
}, 40_000);

test("how long they stayed, where they came from, and what they came with", async () => {
  const about = { locale: "fr-CH", timezoneId: "Europe/Zurich", referer: "https://www.pinterest.com/pin/7781?user=lea", query: `utm_source=letter&utm_medium=lea%40acme.example&utm_campaign=${"december ".repeat(9)}&utm_term=lamps&token=SECRET` };
  await visit(async (page) => {
    await page.waitForTimeout(500);
    await press(page, "order");
    await page.waitForTimeout(100);
  }, about);
  const [basket, order] = said("page.viewed");
  expect(basket).toMatchObject({ "page.referrer": "www.pinterest.com", "page.source": "letter", "page.campaign": "december ".repeat(9).slice(0, 60), "page.language": "fr", "page.zone": "Europe/Zurich" });
  expect(Number(basket!["page.stayedMs"])).toBeWithin(600, 5_000);
  expect(Number(order!["page.stayedMs"])).toBeWithin(100, 2_000);
  // The medium held an address. And only the first page says where they came from.
  for (const name of ["page.medium", "page.sample"]) expect(basket).not.toHaveProperty([name]);
  for (const name of ["page.referrer", "page.source"]) expect(order).not.toHaveProperty([name]);
  expect(bodies).not.toMatch(/lea@|SECRET|lamps|(?<![\da-f.])7781(?![\da-f])/);
}, 20_000);

test("nothing typed, no value of an address, no body and no name in a link ever leaves", async () => {
  await visit(async (page) => {
    await page.fill("#coupon", "LEA-SECRET");
    for (const id of ["pay", "throw", "reject", "order"]) await press(page, id);
    await page.waitForTimeout(300);
  });
  expect(said("page.failed").map(({ message }) => message)).toEqual(["TypeError: No total in https://shop.example/orders", "Error: Object was thrown"]);
  // With the place of each call, or no source map can read it.
  expect((said("page.failed")[0]!.error as { stack: string }).stack).toMatch(/\/assets\/index-[\w-]+\.js:\d+:\d+/);
  expect(bodies).not.toMatch(/lea@|Lea|LEA|4242424|(?<![\da-f.])7781(?![\da-f])|SECRET/);
}, 20_000);

/** The same mistake, in the words of each. */
const NO_X = { chrome: "TypeError: Cannot read properties of null (reading 'x')", webkit: "TypeError: null is not an object (evaluating 'null.x')", firefox: 'TypeError: can\'t access property "x" of null' };
/** None of them looks like an id: what is hidden is what the code of the app does not write. */
const [NANOID, LETTERS] = ["V1StGXR8_Z5jdHi6B-myT", "kYxQvBnMpLzRtWsDfGhJkLmN"];
test("a token, a name and an e-mail stay in the page, wherever the app shows them", async () => {
  await visit(async (page) => {
    await page.evaluate((letters) => {
      history.pushState({}, "", `/orders/${letters}#access_token=${letters}`);
      document.querySelector("main")!.innerHTML = `
        <ul role="listbox"><li id="row-${letters}" role="option" tabindex="0">Noor Haddad</li></ul>
        <table><tbody><tr><td><button id="cell">Noor Haddad</button></td></tr></tbody></table>
        <a id="away" href="/orders/${letters}">Noor Haddad</a><button id="mail" data-testid="row-${letters}">Remove noor@northwind.example</button>
        <div id="box" role="checkbox" aria-checked="false" tabindex="0">Diabetes Nine</div><button id="turn" role="switch" aria-checked="false" aria-label="Diabetes Nine">On</button><ul role="menu"><li id="pick" role="menuitemradio" tabindex="0">Diabetes Nine</li></ul>
        <button id="face"><img alt="Noor Haddad"></button><button id="marked" data-vigie="Switch account">Sign in as Noor Haddad</button>
        <img src="/uploads/${letters}.jpg">`;
      document.querySelector("#away")!.addEventListener("click", (event) => event.preventDefault());
    }, LETTERS);
    for (const id of [`row-${LETTERS}`, "cell", "away", "mail", "box", "turn", "pick", "face", "marked"]) await press(page, id);
    await page.evaluate(([nanoid, letters]) => {
      void fetch(`/api/orders/${nanoid}`);
      console.error(new Error(`No page for ${location.href}`));
      const script = document.createElement("script");
      script.textContent = "null.x";
      document.body.append(script);
      void letters;
    }, [NANOID, LETTERS]);
    await page.waitForTimeout(300);
    await page.evaluate((nanoid) => history.pushState({}, "", `/invite/${nanoid}`), NANOID);
  });
  for (const secret of [NANOID, LETTERS, "Noor", "noor", "Haddad", "Diabetes"]) expect(bodies).not.toContain(secret);
  const views = said("page.viewed");
  expect(views.map((one) => one["route.pattern"])).toEqual(["/basket", "/orders/:id", "/:id/:id"]);
  expect((views[1]!["page.clicks"] as { name: string }[]).map(({ name }) => name)).toEqual(["link to /orders/:id", 'button "Remove #"', 'button "Switch account"']);
  expect(said("page.failed").map(({ message }) => message)).toEqual([`Error: No page for ${origin}/orders/:id`, NO_X[ENGINE]]);
  expect(said("page.asset_failed").map((one) => one["asset.name"])).toEqual(["/:id/*.jpg"]);
}, 20_000);

test("a link in a drawing, and a file that Safari does not name", async () => {
  await visit(async (page) => {
    await page.evaluate(() => {
      document.querySelector("main")!.innerHTML = '<svg width="100" height="100"><a href="/orders/7781"><rect width="100" height="100" /></a></svg>';
      document.querySelector("svg")!.addEventListener("click", (event) => event.preventDefault());
      void Promise.reject(new TypeError("Importing a module script failed."));
    });
    await page.click("rect");
    await page.waitForTimeout(100);
  });
  expect(said("page.viewed")[0]!["page.clicks"]).toMatchObject([{ name: "link to /orders/:id" }]);
  expect(said("page.asset_failed").map(({ message }) => message)).toEqual(["A file of the app did not load"]);
  expect(said("page.failed")).toEqual([]);
}, 20_000);

test("more than a browser lets a page keep alive still arrives", async () => {
  await visit(async (page) => {
    await page.evaluate(() => {
      for (const name of "abcdefghijkl") console.error(Object.assign(new Error(`Problem ${name}`), { stack: `Error: x\n${"    at pay (https://shop.example/assets/index-abc123.js:1:23456)\n".repeat(110)}` }));
    });
    await page.waitForTimeout(6_000);
  });
  expect(said("page.failed")).toHaveLength(12);
}, 20_000);

test("a button that does nothing, and one that is pressed again because it does not answer", async () => {
  await visit(async (page) => {
    await press(page, "dead");
    await page.waitForTimeout(1_200);
    // It says so itself, as an error.
    await press(page, "throw");
    await page.waitForTimeout(1_200);
    for (let i = 0; i < 4; i++) await press(page, "slow");
    await page.waitForTimeout(900);
    await press(page, "pay");
    await page.waitForTimeout(1_200);
  });
  expect(said("page.click_ignored").map((one) => [one["click.on"], one.reason])).toEqual([['button "Compare"', "NOTHING_HAPPENED"], ['button "Refresh"', "STILL_WAITING"]]);
}, 20_000);

test.each(["gone", "page"] as const)("a tab that was open during a deploy asks for a file that is gone (%s): one problem, that names it", async (answer) => {
  await visit(async (page) => {
    isDeployed = answer;
    await press(page, "more");
    await page.waitForTimeout(300);
    await press(page, "more");
    await page.waitForTimeout(300);
  });
  expect(said("page.asset_failed")).toMatchObject([{ "asset.name": "/assets/late.js", "asset.kind": "chunk", error: { name: "FileNotLoaded", message: "A file of the app is not there any more" } }]);
  expect(said("page.failed")).toEqual([]);
}, 20_000);

test("whoever asked not to be followed is not, unless the app decides otherwise", async () => {
  const askedNot = () => Object.defineProperty(navigator, "globalPrivacyControl", { value: true });
  const act = async (page: Page) => {
    await press(page, "pay");
    await press(page, "throw");
    await page.waitForTimeout(200);
  };
  expect(await visit(act, { before: askedNot })).toEqual([]);
  expect(traces).toEqual([null]);
  await builtWith({ consent: "always" });
  expect((await visit(act, { before: askedNot })).length).toBeGreaterThan(0);
  await builtWith({ consent: "ask" });
  expect(await visit(act)).toEqual([]);
  await visit(async (page) => {
    await act(page);
    await page.evaluate("vigie.consent(true)");
  });
  expect(said("page.viewed")).toHaveLength(1);
  expect(said("page.failed")).toHaveLength(1);
  await visit(async (page) => {
    await page.evaluate("vigie.consent(false)");
    await act(page);
  });
  expect(got).toEqual([]);
  // They changed their mind. What was done before stays unsaid.
  await visit(async (page) => {
    await page.evaluate("vigie.consent(false)");
    await press(page, "throw");
    await page.evaluate("vigie.consent(true)");
    await press(page, "reject");
    await page.waitForTimeout(200);
  });
  expect(said("page.failed").map(({ message }) => message)).toEqual(["Error: Object was thrown"]);
}, 40_000);

test("each part goes off by its name, and a share of the visits still says every problem", async () => {
  await builtWith({ off: ["calls", "clicks", "vitals"] });
  await visit(async (page) => {
    for (const id of ["dead", "pay", "throw"]) await press(page, id);
    await page.waitForTimeout(1_200);
  });
  expect(got.map(({ operation, span }) => operation ?? span).toSorted()).toEqual(["page.failed", "page.viewed"]);
  expect(Object.keys(said("page.viewed")[0]!).filter((name) => name.startsWith("vitals."))).toEqual([]);
  expect(traces).toEqual([null]);
  await builtWith({ sample: 0.999999 });
  await visit((page) => press(page, "pay"));
  expect(said("page.viewed")).toMatchObject([{ "page.sample": 0.999999 }]);
  await builtWith({ sample: 0 });
  await visit(async (page) => {
    for (const id of ["pay", "throw"]) await press(page, id);
    await page.waitForTimeout(200);
  });
  expect(got.map(({ operation }) => operation)).toEqual(["page.failed"]);
}, 40_000);

/** What a select of Reka, MUI or Headless UI looks like: a button that shows what was chosen in its list. */
const LISTS = `
  <button id="who" role="combobox" aria-expanded="false">Noor Haddad</button>
  <button id="whom" aria-haspopup="listbox"><span>Noor Haddad</span></button>
  <div role="listbox"><button id="drop">Remove Noor Haddad</button></div>
  <button id="named" role="combobox" data-vigie="Customer">Noor Haddad</button>`;
const shows = (page: Page, html: string) => page.evaluate((html) => void (document.querySelector("main")!.innerHTML = html), html);
const namesOf = (view: Said | undefined) => ((view?.["page.clicks"] ?? []) as { name: string }[]).map(({ name }) => name);

test("what someone chose in a list does not leave with the button that opens it", async () => {
  await builtWith({});
  await visit(async (page) => {
    await shows(page, LISTS);
    for (const id of ["who", "whom", "drop", "named"]) await press(page, id);
    await page.waitForTimeout(1_200);
  });
  expect(bodies).not.toMatch(/Noor|Haddad/);
  expect(namesOf(said("page.viewed")[0])).toEqual(['combobox "Customer"']);
}, 20_000);

/** Each says someone's name, in one of the ways a button has. */
const BUTTONS = `
  <button id="text">Delete CV-Haddad.pdf</button><button id="label" aria-label="Message Noor">M</button><button id="title" title="Noor Haddad"></button>
  <div role="tablist"><button id="tab" role="tab">Noor Haddad</button></div>
  <button id="slow">Noor Haddad</button>
  <button id="known" data-vigie="Account">Noor Haddad</button><button id="place" class="face" data-vigie="">Noor Haddad</button>
  <a id="link" href="/orders/7781">Noor Haddad</a>`;
const pressAll = async (page: Page) => {
  await shows(page, BUTTONS);
  await page.evaluate(() => {
    document.querySelector("#link")!.addEventListener("click", (event) => event.preventDefault());
    // Slow enough for the browser to time the press.
    for (const id of ["text", "known"]) document.querySelector(`#${id}`)!.addEventListener("click", () => {
      const from = performance.now();
      while (performance.now() - from < 120);
      void fetch("/api/slow");
    });
  });
  for (const id of ["text", "label", "title", "tab", "known", "place", "link"]) {
    await press(page, id);
    await page.waitForTimeout(200);
  }
  for (let i = 0; i < 4; i++) await press(page, "slow");
  await page.waitForTimeout(1_200);
  await page.evaluate(() => console.error(new Error("No total")));
};

test("texts: false reads no text of a button, for a view, a trace, a problem or how late it answered", async () => {
  await builtWith({ texts: false });
  await visit(pressAll);
  expect(bodies).not.toMatch(/Noor|Haddad|CV-/);
  expect(namesOf(said("page.viewed")[0])).toEqual(['button "Account"', "link to /orders/:id"]);
  const clicks = got.flatMap(({ span }) => (span?.startsWith("click ") ? [span] : []));
  expect([...new Set(clicks)]).toEqual(["click main > button", 'click button "Account"', "click button#slow"]);
  expect(said("page.click_ignored").length).toBeGreaterThan(0);
  expect(String(said("page.failed")[0]!.breadcrumbs)).toContain('button \\"Account\\"');
  if (said("page.viewed")[0]!["vitals.inpElement"]) expect(said("page.viewed")[0]!["vitals.inpElement"]).toMatch(/^(?:main > button|button "Account")$/);
}, 30_000);

test('data-vigie="" leaves a button without a name, only its place', async () => {
  await builtWith({});
  await visit(async (page) => {
    await shows(page, BUTTONS);
    await press(page, "place");
    await page.waitForTimeout(1_200);
  });
  expect(bodies).not.toMatch(/Noor|Haddad/);
  expect(namesOf(said("page.viewed")[0])).toEqual([]);
  expect(said("page.click_ignored").map((one) => one["click.on"])).toEqual(["main > button.face"]);
}, 20_000);

/** The part of Vue Router that is used: its routes, its guards and what it finds for an address. */
const ROUTER = `
export function createRouter({ history, routes }) {
  const [before, after] = [[], []];
  const nowhere = { path: "/", params: {}, matched: [], meta: {} };
  let here = nowhere;
  const resolve = (address) => {
    const path = address.replace(/[?#].*/, "");
    for (const route of routes) {
      const found = route.rule.exec(path);
      if (found) return { path, params: found.groups ?? {}, matched: [route], meta: route.meta ?? {} };
    }
    return { ...nowhere, path };
  };
  const go = async (address, write) => {
    const [to, from] = [resolve(address), here];
    for (const guard of before) guard(to, from);
    await to.matched[0]?.load?.();
    if (write) globalThis.history.pushState({}, "", address);
    here = to;
    for (const each of after) each(to, from);
  };
  return { options: { history, routes }, resolve, beforeEach: (guard) => before.push(guard), afterEach: (each) => after.push(each), push: (address) => go(address, true), start: () => go(location.pathname + location.search, false) };
}`;
const PUBLIC_SITE = `
import { createRouter } from "vue-router";
const show = (html) => { document.querySelector("main").innerHTML = html; };
const routes = [
  { path: "/orders/:id()", rule: /^\\/orders\\/(?<id>[^/]+)$/ },
  { path: "/exam/:code()", rule: /^\\/exam\\/(?<code>[^/]+)$/, meta: { vigie: false }, load: () => fetch("/api/exam/7781") },
  { path: "/:slug(.*)*", rule: /^\\/.*$/ },
];
const router = createRouter({ history: { base: "" }, routes });
document.addEventListener("click", (event) => {
  const link = event.target.closest("a");
  if (!link) return;
  event.preventDefault();
  router.push(link.getAttribute("href"));
});
show('<h1>Site</h1><button id="act">Start</button><a id="guide" href="/guides/first-order?ref=lea#top">Guide</a><a id="order" href="/orders/7781">Order</a><a id="mail" href="/unsubscribe/lea@acme.example">Mail</a><a id="exam" href="/exam/AB-7781">Exam</a><a id="far" href="https://partner.example/lea">Partner</a>');
document.querySelector("#act").addEventListener("click", () => { fetch("/api/answers/7781"); });
router.start();`;
async function site(options: Options) {
  mkdirSync(join(root, "node_modules/vue-router"), { recursive: true });
  writeFileSync(join(root, "node_modules/vue-router/package.json"), '{ "name": "vue-router", "version": "4.6.0", "type": "module", "exports": "./index.js" }');
  writeFileSync(join(root, "node_modules/vue-router/index.js"), ROUTER);
  writeFileSync(join(root, "src/main.js"), PUBLIC_SITE);
  try {
    await builtWith(options);
  } finally {
    writeFileSync(join(root, "src/main.js"), APP);
  }
}
const go = async (page: Page, ...ids: string[]) => {
  for (const id of ids) {
    await press(page, id);
    await page.waitForTimeout(150);
  }
};

test("addresses: public says the path of a page that one route takes with all others, and no value of any other route", async () => {
  await site({ addresses: "public" });
  await visit((page) => go(page, "guide", "order", "mail"));
  const views = said("page.viewed");
  expect(views.map((one) => [one["route.pattern"], one["page.from"]])).toEqual([["/basket", undefined], ["/guides/first-order", "/basket"], ["/orders/:id", "/guides/first-order"], ["/unsubscribe/:id", "/orders/:id"]]);
  expect(views.flatMap(namesOf)).toEqual(["link to /guides/first-order", "link to /orders/:id", "link to /unsubscribe/:id"]);
  await visit((page) => go(page, "act"));
  expect(got.map(({ span }) => span)).toContain("GET /api/answers/:id");
  expect(bodies).not.toMatch(/(?<![\da-f.])7781(?![\da-f])|lea@|ref=/);
  // As in 2.0.1 without it.
  await site({});
  await visit((page) => go(page, "guide"));
  expect(said("page.viewed").map((one) => one["route.pattern"])).toEqual(["/:slug(.*)*", "/:slug(.*)*"]);
}, 40_000);

test("a page that stays out: no view, no press, no call and no problem of it, whichever way they came", async () => {
  await site({});
  const inside = async (page: Page) => {
    await go(page, "act");
    await page.evaluate(() => {
      console.error(new Error("Wrong answer of Lea"));
      void Promise.reject(new Error("Exam of Lea"));
      document.body.append(Object.assign(new Image(), { src: "/uploads/lea.png" }));
    });
    await page.waitForTimeout(1_200);
  };
  await visit(async (page) => {
    await go(page, "exam");
    await inside(page);
    await go(page, "order");
    await page.evaluate(() => console.error(new Error("No order")));
    await page.waitForTimeout(100);
  });
  expect(said("page.viewed").map((one) => [one["route.pattern"], one["page.from"]])).toEqual([["/:slug(.*)*", undefined], ["/orders/:id", undefined]]);
  expect(said("page.failed").map(({ message }) => message)).toEqual(["Error: No order"]);
  expect(bodies).not.toMatch(/api\/(?:exam|answers)|Lea|\bStart\b/);
  // Its calls carry no trace either.
  expect(traces.filter(Boolean)).toEqual([]);

  // Straight to it, by an address that someone was sent.
  const context = await browser.newContext();
  const page = await context.newPage();
  [got, bodies, traces] = [[], "", []];
  await page.goto(`${origin}/exam/AB-7781`);
  await inside(page);
  await page.goto("about:blank");
  await Bun.sleep(300);
  await context.close();
  expect(got).toEqual([]);
  expect(traces).toEqual([null, null]);
}, 40_000);

const callsOf = () => got.flatMap(({ span, kind }) => (kind === "client" ? [span] : [])).toSorted();
/** What the browser itself says that the page loaded, without its calls and without Vigie. */
const filesIn = (page: Page) => page.evaluate(() => (performance.getEntriesByType("resource") as PerformanceResourceTiming[]).filter(({ initiatorType, name }) => !/fetch|xml|beacon|other/.test(initiatorType) && !name.includes("/vigie-")).length);

test("what a framework loads ahead of a click is a file of the page and no call, and is said when it fails", async () => {
  await builtWith({});
  let files = 0;
  await visit(async (page) => {
    await page.evaluate(async () => {
      const ahead = (path: string, headers: Record<string, string>) => fetch(path, { headers });
      await Promise.all(["/guides/one/_payload.json?_b=1", "/_payload.json", "/guides/broken/_payload.json", "/guides/gone/_payload.json"].map((path) => fetch(path)));
      // Next: 1 to 3 is ahead, and 4 is someone who goes there.
      await Promise.all(["1", "2", "3", "4"].map((kind) => ahead(`/api/pages?_rsc=${kind}`, { "next-router-prefetch": kind })));
      await ahead("/api/orders", { purpose: "prefetch" });
      // One that the app asks for itself.
      await fetch("/data/catalog.json");
    });
    files = await filesIn(page);
  }, { atOnce: true });
  expect(callsOf()).toEqual(["GET /:id/broken/_payload.json", "GET /:id/:id/_payload.json", "GET /:id/:id", "GET /api/:id"].toSorted());
  expect(got.filter(({ kind }) => kind === "client").map((one) => one["http.response.status_code"]).toSorted()).toEqual([200, 200, 404, 500]);
  const [view] = said("page.viewed");
  // Two of Nuxt, three of the App Router and one of the Pages Router.
  expect(view).toMatchObject({ "page.files": files + 6, "calls.count": 4, "calls.failed": 1, "calls.broken": 1 });
}, 20_000);

test("quiet: a path of the site that works says nothing, by how it begins or ends, and one that fails is said", async () => {
  await builtWith({ quiet: ["/data/", "*.geo"] });
  let files = 0;
  await visit(async (page) => {
    await page.evaluate(async (far) => {
      const old = (path: string) => new Promise((done) => {
        const request = new XMLHttpRequest();
        request.open("GET", path);
        request.addEventListener("loadend", done);
        request.send();
      });
      const gone = new AbortController();
      const left = fetch("/data/slow.json", { signal: gone.signal }).catch(() => {});
      gone.abort();
      const given = new XMLHttpRequest();
      given.open("GET", "/data/slow.json");
      given.send();
      given.abort();
      await Promise.all([left, fetch("/data/a.json"), old("/data/b.json"), fetch("/maps/paris.geo"), fetch("/data/gone.json"), old("/data/broken.json"), fetch(`${far}/data/c.json`), fetch("/api/data/7781")]);
      document.querySelector("#dead")!.addEventListener("click", () => void fetch("/data/a.json"));
      document.querySelector("#p")!.addEventListener("click", () => void fetch("/data/gone.json"));
    }, origin.replace("localhost", "127.0.0.1"));
    await press(page, "dead");
    await page.waitForTimeout(1_200);
    files = await filesIn(page);
    await press(page, "p");
    await page.waitForTimeout(1_200);
    await page.evaluate(() => console.error(new Error("No map")));
  }, { atOnce: true });
  const far = new URL(origin.replace("localhost", "127.0.0.1")).host;
  expect(callsOf()).toEqual(["GET /:id/:id", "GET /:id/:id", "GET /:id/:id", `GET ${far}/:id/:id`, "GET /api/:id/:id"].toSorted());
  const [view] = said("page.viewed");
  expect(view).toMatchObject({ "page.files": files + 4, "calls.failed": 1 });
  // A press that asked for nothing else is no trace, and is still one that did something.
  expect(got.flatMap(({ span }) => (span?.startsWith("click ") ? [span] : []))).toEqual(["click p#p"]);
  expect((view!["page.clicks"] as { name: string; trace?: string }[])).toEqual([expect.objectContaining({ name: 'button "Compare"' })]);
  expect((view!["page.clicks"] as { trace?: string }[])[0]!.trace).toBeUndefined();
  expect(said("page.click_ignored")).toEqual([]);
  const crumbs = JSON.parse(String(said("page.failed")[0]!.breadcrumbs)) as { category: string; status?: number }[];
  expect(crumbs.filter(({ category }) => category === "fetch").map(({ status }) => status).toSorted()).toEqual([200, 200, 404, 404, 500]);
}, 20_000);
