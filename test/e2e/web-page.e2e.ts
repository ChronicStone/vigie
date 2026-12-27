/** The browser part of @vigiejs/web in a real browser (BROWSER=webkit and BROWSER=firefox for the two others), on a small app built with it: what leaves the page, and what never does. */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Browser, type BrowserContextOptions, type Page } from "playwright-core";
import { ENGINE, launch } from "./browser.ts";
import { build } from "vite";
import { type Options, vigie } from "../../packages/web/build/vite/index.js";

type Said = Record<string, unknown> & { operation?: string; span?: string };
const root = mkdtempSync(join(import.meta.dir, ".page-"));
let got: Said[] = [];
let bodies = "";
let traces: (string | null)[] = [];
let dist = "";
/** After a deploy, the files of the build before are not there any more. */
let isDeployed: false | "gone" | "page" = false;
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
      return Response.json({ ok: true }, { status: pathname.includes("broken") ? 500 : 200 });
    }
    const name = pathname.split("/").at(-1)!;
    if (isDeployed && name.startsWith("late-")) return isDeployed === "gone" ? new Response("gone", { status: 404 }) : new Response("<!doctype html>", { headers: { "content-type": "text/html" } });
    const file = Bun.file(join(dist, name.includes(".") ? pathname : "index.html"));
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

async function builtWith(options: Options) {
  dist = join(root, `dist-${Bun.randomUUIDv7()}`);
  await build({ root, configFile: false, logLevel: "silent", build: { outDir: dist, minify: false }, plugins: [vigie({ url: origin, maps: false, ...options })] });
}
/** Opens the app, does something, leaves, and gives what was said. */
async function visit(act: (page: Page) => Promise<void>, about: BrowserContextOptions & { before?: () => void; query?: string; referer?: string } = {}) {
  const { before, query = "email=lea@acme.example", referer, ...options } = about;
  [got, bodies, traces, isDeployed] = [[], "", [], false];
  const context = await browser.newContext(options);
  const page = await context.newPage();
  if (before) await page.addInitScript(before);
  await page.goto(`${origin}/basket?${query}#top`, { referer });
  await page.waitForTimeout(100);
  await act(page);
  await page.goto("about:blank");
  await Bun.sleep(300);
  if (process.env.SHOW) console.log(JSON.stringify(got, null, 1));
  await context.close();
  return got;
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
  expect(basket).toMatchObject({ service: "shop", "route.pattern": "/basket", "page.how": "load", "page.device": "computer", "page.rendered": "browser", "vitals.lcpElement": "main > h1", "page.clicks": [{ name: 'button "Pay #.#"', testId: "pay" }, { name: "link to /orders/:id" }] });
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
  expect(bodies).not.toMatch(/lea@|SECRET|lamps|7781/);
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
  expect(bodies).not.toMatch(/lea@|Lea|LEA|4242424|7781|SECRET/);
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
