/** What Vigie says when it has little to say: an app that is slow to answer, an alert that waits, an app that only sends events of its own. Needs what places.e2e.ts needs. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page, Route } from "playwright-core";
import { answering, SIGNATURE } from "../../sdk/app.ts";
import { complaintsOf, createOwner, createProject, ENVIRONMENT, type Running, start } from "./running.ts";

setDefaultTimeout(60_000);
/** Inside the project, where `@vigiejs/sdk` is found. */
const folder = join(import.meta.dir, `.little-to-say-${process.pid}`);
const file = join(folder, "shop.ts");
const code = (address: string) => `
  import { vigie } from "@vigiejs/sdk";
  vigie.project("default", { app: { production: "${address}" } });
  type Row = { id: string; total: number; state: string };
  const load = (id: string): Row => ({ id, total: 42, state: "Paid" });
  const order = vigie.entity("order", { of: {} as Row, title: ({ id }) => \`Order \${id}\`, columns: ({ total, state }) => ({ Total: total, State: state }), load });
  const parcel = vigie.entity("parcel", { of: {} as Row, title: ({ id }) => \`Parcel \${id}\`, columns: ({ state }) => ({ State: state }), load });
  const refund = vigie.entity("refund", { of: {} as Row, title: ({ id }) => \`Refund \${id}\`, columns: ({ total }) => ({ Total: total }), load: () => { throw new Error("The table is locked"); } });
  vigie.alert("slow-checkout", { on: "requests", p95: "duration", above: "2s", over: "10m", atLeast: 100_000 });
  vigie.screen("home", (page) => [order.card("7781"), page.chart, page.now, parcel.card("P-12"), page.routes, page.issues, refund.card("R-3"), ...page]);
`;
/** What a test asks of the pictures it leaves, for a person to look at. */
const shots = process.env.SHOTS;
const shoot = async (name: string) => void (shots && (await page.screenshot({ path: join(shots, `${name}.png`) })));

let vigie: Running;
let page: Page;
let app: ReturnType<typeof Bun.serve>;
let answer: ReturnType<typeof answering> | undefined;

beforeAll(async () => {
  app = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch: async (request) => {
      const body = await request.text();
      if (body.includes("P-12")) await Bun.sleep(8_000);
      const { status, body: said } = await answer!(body, request.headers.get(SIGNATURE));
      return Response.json(said, { status });
    },
  });
  mkdirSync(folder);
  writeFileSync(file, code(`http://127.0.0.1:${app.port}`));
  vigie = await start({ hours: 1 });
  page = await vigie.open({ viewport: { width: 1440, height: 1500 } });
  await createOwner(page, vigie.setupCode);
  await createProject(page, "Atelier");
  const token = /va_\w+/.exec(await vigie.run(["token", "--kind", "api", "--name", "CI", "--scope", "apply"]))![0];
  const key = /vp_[\w-]+/.exec(await vigie.run(["apply", folder], { VIGIE_TOKEN: token }))![0];
  answer = answering({ key, environment: "production", definitions: () => import(file) });
}, 240_000);
afterAll(async () => {
  await vigie?.stop();
  await app?.stop(true);
  rmSync(folder, { recursive: true, force: true });
});
const home = (project: string) => page.goto(`/?${new URLSearchParams({ project, env: ENVIRONMENT })}`);

test("a slow app holds only the block that waits for it, and each one says why it has nothing", async () => {
  await home("default");
  const slow = page.getByText("Your app did not answer in 4 s.");
  await page.getByRole("region", { name: "Order 7781" }).getByText("Paid").waitFor({ timeout: 3_500 });
  // The one that waits is named already, and the page around it is there.
  await page.getByRole("region", { name: "Parcel" }).getByText("P-12").waitFor({ timeout: 1_000 });
  await page.getByRole("region", { name: "Requests" }).waitFor({ timeout: 1_000 });
  expect(await slow.count()).toBe(0);
  await shoot("slow-app-1-waiting");
  await slow.waitFor({ timeout: 8_000 });
  await page.getByText(/^Your app said: /).waitFor();
  await page.waitForLoadState("networkidle");
  await shoot("slow-app-2-answered");
  expect(complaintsOf(page)).toEqual([]);
});

test("an alert that waits for more events than ever came says so on its page", async () => {
  await page.goto(`/alerts/slow-checkout?${new URLSearchParams({ project: "default", env: ENVIRONMENT })}`);
  await page.getByRole("region", { name: "Last 30 days" }).getByText("Never 100,000 in 10 min").waitFor();
  expect(await page.getByText("Nothing measured").count()).toBe(0);
  await shoot("alert-waits");
  expect(complaintsOf(page)).toEqual([]);
});

const print = (project: string, ago = "0 SECOND") => vigie.sql(`INSERT INTO logs (Timestamp, Project, ServiceName, Environment, SeverityText, Body, LogAttributes) VALUES (now64() - INTERVAL ${ago}, '${project}', 'till', '${ENVIRONMENT}', 'info', '', map('operation', 'ticket.printed'))`);
/** The block waits under this name too: its figure is what came. */
const oneEvent = () => page.getByRole("region", { name: "Events" }).getByText("1", { exact: true }).first().waitFor({ timeout: 25_000 });

test("the first line of all takes the place of the one that connects an app, with nothing pressed", async () => {
  await createProject(page, "Booth");
  await home("booth");
  await page.locator("main").getByText("No app connected").waitFor();
  await print("booth");
  await oneEvent();
  expect(await page.locator("main").innerText()).not.toMatch(/No app connected|Nothing in this period/);
  expect(complaintsOf(page)).toEqual([]);
});

test("a line that comes while Home is looking is on Home, which never says there is nothing in a period it is in", async () => {
  await createProject(page, "Kiosk");
  // An app that sent something once: Home is drawn, and finds nothing in its period.
  await print("kiosk", "3 DAY");
  // The figures are read, and only then the line comes: when the last one came is asked after it.
  let isSent = false;
  await page.route(/\/_serverFn\//, async (route) => {
    const first = await route.fetch();
    if (isSent || !(await first.text()).includes('"sends"')) return route.fulfill({ response: first });
    isSent = true;
    await print("kiosk");
    return route.fulfill({ response: await route.fetch() });
  });
  await home("kiosk");
  await oneEvent().catch(() => {});
  const says = await page.locator("main").innerText();
  // One may be on its way still: what comes of it is not looked at.
  await page.unrouteAll({ behavior: "ignoreErrors" });
  expect(isSent).toBe(true);
  expect(says).not.toContain("Nothing in this period");
  expect(says).toContain("Events");
  expect(complaintsOf(page)).toEqual([]);
});

test("a dashboard that is opened first, and one that is not there, say so and break nothing", async () => {
  complaintsOf(page);
  const open = async (id: string) => { const other = await vigie.open({ storageState: await page.context().storageState(), viewport: { width: 1440, height: 1000 } }); await other.goto(`/dashboards/${id}?${new URLSearchParams({ project: "default", env: ENVIRONMENT })}`); return other; };
  // Nothing is known of it yet, on a machine that never opened it: every answer is held, and its wait stands.
  const fresh = await open("database");
  await fresh.route(/\/_serverFn\//, async (route) => { await Bun.sleep(400); await route.continue().catch(() => {}); });
  await fresh.evaluate(() => localStorage.removeItem("vigie-last"));
  await fresh.reload();
  await fresh.locator("main [data-piece=chart]").first().waitFor();
  await fresh.waitForLoadState("networkidle");
  expect(complaintsOf(fresh)).toEqual([]);
  await fresh.close();
  const gone = await open("nobody-made-this-one");
  await gone.getByRole("link", { name: "All dashboards" }).waitFor();
  expect(complaintsOf(gone).filter((one) => !one.includes("404"))).toEqual([]);
  await gone.close();
});

test("the periods run from the shortest to the longest, on a phone too, where all of them are in the menu", async () => {
  await home("default");
  const listed = async () => { await page.getByRole("button", { name: /^(Other periods|Period, )/ }).click(); await page.getByRole("menuitem").first().waitFor(); const all = await page.getByRole("menuitem").allInnerTexts(); await page.keyboard.press("Escape"); return all; };
  expect(await listed()).toEqual(["Last 15 minutes", "Last 7 days", "Last 30 days"]);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(`/dashboards/database?${new URLSearchParams({ project: "default", env: ENVIRONMENT, range: "1h" })}`);
  expect(await listed()).toEqual(["Last 15 minutes", "Last hour", "Last 6 hours", "Last 24 hours", "Last 7 days", "Last 30 days"]);
  // The widest period, beside a name that stays whole: the bar keeps its margin.
  await page.goto(`/services/providers?${new URLSearchParams({ project: "default", env: ENVIRONMENT, from: String(+new Date(2026, 10, 28, 3)), to: String(+new Date(2026, 11, 28, 4)) })}`);
  await page.getByRole("button", { name: /^Period, / }).waitFor();
  await page.waitForTimeout(400);
  expect(await page.locator("header:has(h1)").evaluate((bar) => Math.round(innerWidth - Math.max(...[...bar.querySelectorAll("button")].map((one) => one.getBoundingClientRect().right))))).toBe(8);
  await page.setViewportSize({ width: 1440, height: 1500 });
  complaintsOf(page);
});

test("an app that only sends events of its own has them on Home, and is not asked to connect", async () => {
  await home("atelier");
  const toConnect = page.locator("main").getByRole("link", { name: /^Connect / });
  await toConnect.first().waitFor();
  await vigie.sql(`INSERT INTO logs (Timestamp, Project, ServiceName, Environment, SeverityText, Body, LogAttributes) SELECT now64() - number * 17 - (number % 7) * 40, 'atelier', 'till', '${ENVIRONMENT}', 'info', '', map('operation', 'ticket.printed') FROM numbers(150)`);
  await home("atelier");
  await page.getByRole("region", { name: "Events" }).waitFor();
  await page.waitForLoadState("networkidle");
  expect(await toConnect.count()).toBe(0);
  await shoot("own-events");
  expect(complaintsOf(page)).toEqual([]);
});

test("an empty page says what is missing in one line at its top, over the page to come, and a search changes nothing around it", async () => {
  const where = async () => page.evaluate(() => {
    const band = document.querySelector<HTMLElement>("[data-nothing]")!;
    const box = band.getBoundingClientRect();
    const main = document.querySelector("#main")!.getBoundingClientRect();
    // What is on top at its place and under it: nothing lies over the page.
    const under = document.elementFromPoint(box.left + box.width / 2, Math.min(innerHeight - 40, box.bottom + 80));
    return { bands: document.querySelectorAll("[data-nothing]").length, sides: [box.left - main.left, main.right - box.right].map(Math.round), top: Math.round(box.top - main.top), height: Math.round(box.height), fits: band.scrollWidth <= band.clientWidth, still: document.querySelectorAll("main [inert][data-still] [data-wait]").length > 0, covered: under?.closest("#main") === null, floats: ["absolute", "fixed"].includes(getComputedStyle(band).position) };
  });
  for (const [viewport, gutter] of [[{ width: 1440, height: 900 }, 12], [{ width: 375, height: 812 }, 8]] as const) {
    await page.setViewportSize(viewport);
    await page.goto(`/web?${new URLSearchParams({ project: "atelier", env: ENVIRONMENT })}`);
    await page.getByRole("heading", { name: /^No site connected/ }).waitFor();
    const empty = await where();
    expect(empty).toMatchObject({ bands: 1, fits: true, still: true, covered: false, floats: false });
    expect(Math.max(...empty.sides, empty.top)).toBeLessThanOrEqual(gutter);
    expect(empty.height).toBeLessThanOrEqual(viewport.width > 600 ? 56 : 130);
    await shoot(`empty-${viewport.width}`);
    await page.goto(`/logs?${new URLSearchParams({ project: "default", env: ENVIRONMENT, q: "zzzzzz" })}`);
    await page.getByRole("heading", { name: /^Nothing matches/ }).waitFor();
    expect(await where()).toMatchObject({ bands: 1, fits: true, still: false, covered: false, floats: false });
  }
  await page.setViewportSize({ width: 1440, height: 1500 });
  expect(complaintsOf(page)).toEqual([]);
});

const troubles = () => page.locator("[data-piece=band][data-tone=bad]").allInnerTexts().then((all) => all.map((one) => one.replaceAll(/\s*\n\s*/g, " ")));
/** What is said once it is that, or at the end of the time given. */
const comesTo = async (said: (all: string[]) => boolean, most = 100) => { for (let tries = 0; tries < most && !said(await troubles()); tries++) await page.waitForTimeout(200); await page.waitForTimeout(300); return troubles(); };
const nameOf = (url: string) => new URL(url).pathname;

test("when nothing of a page comes it is said once and one press asks for all of it, and one question alone that fails is said by name in the blocks it was for", async () => {
  /** What the page at `address` asks. */
  const asks = async (address: string) => {
    const all = new Set<string>();
    const hear = (request: { url(): string }) => { if (request.url().includes("/_serverFn/")) all.add(nameOf(request.url())); };
    page.on("request", hear);
    await page.goto(`${address}?${new URLSearchParams({ project: "default", env: ENVIRONMENT })}`);
    await page.waitForLoadState("networkidle");
    page.off("request", hear);
    return all;
  };
  const ofFrame = await asks("/settings/account");
  const ofHome = [...(await asks("/"))].filter((name) => !ofFrame.has(name));
  expect(ofHome.length).toBeGreaterThan(3);
  let refused: readonly string[] = ofHome;
  const answers = (route: Route) => (refused.includes(nameOf(route.request().url())) ? route.fulfill({ status: 500, body: "x" }) : route.fallback());
  await page.route(/\/_serverFn\//, answers);
  await page.reload();
  expect(await comesTo((all) => all.length === 1)).toEqual(["Vigie does not answer Try again"]);
  await shoot("nothing-answers");
  refused = [];
  await page.getByRole("button", { name: "Try again" }).click();
  expect(await comesTo((all) => all.length === 0)).toEqual([]);
  await page.waitForLoadState("networkidle");
  expect(await page.locator("main [data-still]").count()).toBe(0);
  const wrong: string[] = [];
  for (const name of ofHome) {
    refused = [name];
    await page.reload();
    await page.waitForLoadState("networkidle");
    const said = await comesTo((all) => all.length > 0, 8);
    if (new Set(said).size < said.length || said.some((one) => !one.endsWith("did not load Try again"))) wrong.push(`${name}: ${said.join(" / ")}`);
  }
  expect(wrong).toEqual([]);
  await page.unroute(/\/_serverFn\//, answers);
  complaintsOf(page);
}, 120_000);

test("what is read beside the map and did not load says so once in its own panel, which keeps its name and Close", async () => {
  const asks = async (pick?: string) => {
    const all = new Set<string>();
    const hear = (request: { url(): string }) => { if (request.url().includes("/_serverFn/")) all.add(nameOf(request.url())); };
    page.on("request", hear);
    await page.goto(`/map?${new URLSearchParams({ project: "default", env: ENVIRONMENT, ...(pick && { pick }) })}`);
    await page.locator("[data-block]").first().waitFor();
    await page.waitForLoadState("networkidle");
    page.off("request", hear);
    return all;
  };
  const ofMap = await asks();
  let refused = [...(await asks("provider:api.paynest.example"))].filter((name) => !ofMap.has(name));
  expect(refused).toHaveLength(1);
  const answers = (route: Route) => (refused.includes(nameOf(route.request().url())) ? route.fulfill({ status: 500, body: "x" }) : route.fallback());
  await page.route(/\/_serverFn\//, answers);
  await page.reload();
  const [said, ...others] = await comesTo((all) => all.length > 0);
  expect([said?.startsWith("This did not load"), others]).toEqual([true, []]);
  const panel = page.getByRole("complementary", { name: "Beside the map" });
  expect(await panel.locator("h2").first().innerText()).toBe("Paynest");
  refused = [];
  await panel.getByRole("button", { name: "Try again" }).click();
  expect(await comesTo((all) => all.length === 0)).toEqual([]);
  expect(await panel.getByRole("list", { name: "Last calls" }).getByRole("listitem").count()).toBeGreaterThan(0);
  await panel.getByRole("button", { name: "Close" }).click();
  await panel.waitFor({ state: "detached" });
  await page.unroute(/\/_serverFn\//, answers);
  complaintsOf(page);
});

test("what is pressed and refused is said in its block, where it can be pressed again or put away", async () => {
  const take = page.getByRole("button", { name: "Take it" });
  // The first one that is nobody's.
  for (let down = 1; down < 6 && !(await take.count()); down++) {
    await page.goto(`/issues?${new URLSearchParams({ project: "default", env: ENVIRONMENT })}`);
    await page.locator("main [role=row] [role=gridcell]").first().waitFor();
    await page.waitForLoadState("networkidle");
    for (let i = 0; i < down; i++) await page.keyboard.press("j");
    await page.keyboard.press("Enter");
    await page.waitForURL(/\/issues\/\w+/);
    await page.waitForLoadState("networkidle");
  }
  let presses = 0;
  const away = (route: Route) => (route.request().method() === "POST" ? (presses++, route.abort()) : route.fallback());
  await page.route(/\/_serverFn\//, away);
  await take.click();
  expect(await comesTo((all) => all.length === 1)).toEqual(["Vigie does not answer Try again"]);
  // In the block that holds the button, and nowhere else.
  expect(await page.locator("[data-piece=object]").filter({ has: take }).locator("[data-piece=band]").count()).toBe(1);
  await shoot("refused");
  const [again, before] = [page.locator("[data-piece=band]").getByRole("button", { name: "Try again" }), presses];
  const wide = (await again.boundingBox())!.width;
  await again.click();
  expect((await again.boundingBox())!.width).toBe(wide);
  await page.waitForTimeout(500);
  expect(presses).toBe(before + 1);
  await page.locator("[data-piece=band]").getByRole("button", { name: "Close" }).click();
  expect(await troubles()).toEqual([]);
  expect(await take.count()).toBe(1);
  await page.unroute(/\/_serverFn\//, away);
  complaintsOf(page);
});
