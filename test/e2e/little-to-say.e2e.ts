/** What Vigie says when it has little to say: an app that is slow to answer, an alert that waits, an app that only sends events of its own. Needs what places.e2e.ts needs. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Page } from "playwright-core";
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

test("a first line that comes while Home is looking is on Home, which never says there is nothing in a period it is in", async () => {
  await createProject(page, "Kiosk");
  const send = () => vigie.sql(`INSERT INTO logs (Timestamp, Project, ServiceName, Environment, SeverityText, Body, LogAttributes) VALUES (now64(), 'kiosk', 'till', '${ENVIRONMENT}', 'info', '', map('operation', 'ticket.printed'))`);
  // The figures are read, and only then the line comes: when the last one came is asked after it.
  let isSent = false;
  await page.route(/\/_serverFn\//, async (route) => {
    const first = await route.fetch();
    if (isSent || !(await first.text()).includes('"sends"')) return route.fulfill({ response: first });
    isSent = true;
    await send();
    return route.fulfill({ response: await route.fetch() });
  });
  await home("kiosk");
  await page.getByRole("region", { name: "Events" }).waitFor({ timeout: 25_000 }).catch(() => {});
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
  // The widest period, beside a name that stays whole and a search: the bar keeps its margin.
  await page.goto(`/customers?${new URLSearchParams({ project: "default", env: ENVIRONMENT, from: String(+new Date(2026, 10, 28, 3)), to: String(+new Date(2026, 11, 28, 4)) })}`);
  await page.getByRole("button", { name: /^Period, / }).waitFor();
  expect(await page.locator("header").first().evaluate((bar) => Math.round(innerWidth - Math.max(...[...bar.querySelectorAll("button")].map((one) => one.getBoundingClientRect().right))))).toBe(12);
  await page.setViewportSize({ width: 1440, height: 1500 });
  complaintsOf(page);
});

test("an app that only sends events of its own has them on Home, and is not asked to connect", async () => {
  await home("atelier");
  await page.getByRole("link", { name: "Connect an app" }).waitFor();
  await vigie.sql(`INSERT INTO logs (Timestamp, Project, ServiceName, Environment, SeverityText, Body, LogAttributes) SELECT now64() - number * 17 - (number % 7) * 40, 'atelier', 'till', '${ENVIRONMENT}', 'info', '', map('operation', 'ticket.printed') FROM numbers(150)`);
  await home("atelier");
  await page.getByRole("region", { name: "Events" }).waitFor();
  await page.waitForLoadState("networkidle");
  expect(await page.getByRole("link", { name: "Connect an app" }).count()).toBe(0);
  await shoot("own-events");
  expect(complaintsOf(page)).toEqual([]);
});

test("an empty page is dark, with what is missing in the middle of it, and a search keeps it lit", async () => {
  const where = async () => page.evaluate(() => {
    const [veil, panel] = [document.querySelector<HTMLElement>("[data-nothing]")!, document.querySelector<HTMLElement>("[data-nothing] > section")!];
    const [around, box] = [veil.getBoundingClientRect(), panel.getBoundingClientRect()];
    const main = document.querySelector("#main")!.getBoundingClientRect();
    return { off: [box.left + box.width / 2 - (around.left + around.width / 2), box.top + box.height / 2 - (around.top + around.height / 2)].map(Math.round), inside: box.left >= main.left && box.right <= main.right && box.bottom <= innerHeight, veil: getComputedStyle(veil).backgroundColor, covers: [Math.round(around.left - main.left), Math.round(around.right - main.right), Math.round(around.bottom - innerHeight)] };
  });
  for (const viewport of [{ width: 1440, height: 900 }, { width: 375, height: 812 }]) {
    await page.setViewportSize(viewport);
    await page.goto(`/web?${new URLSearchParams({ project: "atelier", env: ENVIRONMENT })}`);
    await page.getByRole("heading", { name: /^No site connected/ }).waitFor();
    expect(await where()).toMatchObject({ off: [0, 0], inside: true, covers: [0, 0, 0] });
    expect((await where()).veil).not.toBe("rgba(0, 0, 0, 0)");
    await shoot(`empty-${viewport.width}`);
    await page.goto(`/logs?${new URLSearchParams({ project: "default", env: ENVIRONMENT, q: "zzzzzz" })}`);
    await page.getByRole("heading", { name: /^Nothing matches/ }).waitFor();
    expect(await where()).toMatchObject({ inside: true, veil: "rgba(0, 0, 0, 0)" });
  }
  expect(complaintsOf(page)).toEqual([]);
});
