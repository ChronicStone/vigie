/** A dashboard made with the hands: from the metrics, on the board, with the keys, by an agent, and on a phone. Needs what places.e2e.ts needs. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { type Page } from "playwright-core";
import { GAP } from "../../server/boards/sheet.ts";
import { complaintsOf, createOwner, ENVIRONMENT, type Running, start } from "./running.ts";

setDefaultTimeout(60_000);
let vigie: Running;
let page: Page;
let key: string;
beforeAll(async () => {
  vigie = await start({ hours: 1 });
  page = await vigie.open();
  await createOwner(page, vigie.setupCode);
  key = /v\w_[\w-]+/.exec(await vigie.run(["token", "--kind", "mcp", "--name", "Claude", "--scope", "write"]))![0];
}, 240_000);
afterAll(async () => { await vigie?.stop(); });

type Box = { x: number; y: number; w: number; h: number };
/** Where each chart is on the sheet, by its name, once nothing moves any more. */
async function charts(): Promise<Record<string, Box>> {
  await page.waitForTimeout(300);
  return page.evaluate(() => Object.fromEntries([...document.querySelectorAll<HTMLElement>("[data-id]")].map((one) => { const { e: x, f: y } = new DOMMatrix(getComputedStyle(one).transform); return [one.getAttribute("aria-label")!, { x, y, w: one.offsetWidth, h: one.offsetHeight }]; })));
}
const boxOf = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
const chart = (name: string) => boxOf(`[data-id][aria-label="${name}"]`);
async function drag(from: [number, number], to: [number, number]) {
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(from[0] + 6, from[1] + 6, { steps: 2 });
  await page.mouse.move(...to, { steps: 8 });
  await page.waitForTimeout(80);
  await page.mouse.up();
}
const from = async (metric: string): Promise<[number, number]> => { await page.locator(`[data-line-of="${metric}"]`).scrollIntoViewIfNeeded(); const { x, y } = await boxOf(`[data-line-of="${metric}"]`); return [x + 60, y + 14]; };
const undo = () => page.getByRole("button", { name: "Undo" });

test("metrics are dragged onto an empty board, and the others make room", async () => {
  await page.goto(`/dashboards?${new URLSearchParams({ env: ENVIRONMENT })}`);
  await page.getByRole("button", { name: "New dashboard" }).click();
  await page.getByLabel("Name").fill("Checkout");
  await page.getByRole("button", { name: "Create", exact: true }).click();
  await page.getByText("No chart yet").waitFor();
  const board = await boxOf("[data-board]");
  await drag(await from("all:requests"), [board.x + 300, board.y + 200]);
  const requests = await chart("Requests");
  await drag(await from("all:jobs"), [requests.x + requests.width - 8, requests.y + 120]);
  await drag(await from("all:queries"), [requests.x + 200, requests.y + requests.height + 4]);
  const now = await charts();
  expect(now.Requests!.y).toBe(now.Jobs!.y);
  expect(now.Requests!.w + now.Jobs!.w + GAP).toBe(now["SQL queries"]!.w);
  expect(now["SQL queries"]!.y).toBe(now.Requests!.h + GAP);
});

test("a line is pulled, the corner too, and each gesture is one step back", async () => {
  const before = await charts();
  const line = await boxOf('[data-line][data-dir="v"]');
  await page.keyboard.down("Meta");
  await drag([line.x + 5, line.y + 100], [line.x + 95, line.y + 100]);
  await page.keyboard.up("Meta");
  const wider = await charts();
  expect([wider.Requests!.w - before.Requests!.w, before.Jobs!.w - wider.Jobs!.w]).toEqual([90, 90]);
  await undo().click();
  expect(await charts()).toEqual(before);
  await page.keyboard.press("Meta+Shift+z");
  expect(await charts()).toEqual(wider);
});

test("the keys copy, move and remove", async () => {
  const { x, y } = await chart("Jobs");
  await page.mouse.click(x + 100, y + 20);
  await page.keyboard.press("Meta+d");
  expect(await page.locator("[data-id]").count()).toBe(4);
  await page.keyboard.press("Backspace");
  await page.mouse.click(x + 100, y + 20);
  await page.keyboard.press("Alt+ArrowLeft");
  const now = await charts();
  expect(Object.keys(now)).toHaveLength(3);
  expect(now.Jobs!.x).toBe(0);
});

test("the rail changes the question, and the chart follows it until it has a name", async () => {
  const rail = page.getByRole("complementary", { name: "Builder" });
  await rail.getByRole("combobox", { name: /^Measured by/ }).click();
  await page.getByRole("option", { name: "Slowest 5%" }).last().click();
  await rail.getByRole("combobox", { name: /^Split by/ }).click();
  await page.getByRole("option", { name: "Job", exact: true }).click();
  await page.locator('[data-id][aria-label*="lowest 5%"]').waitFor();
  await rail.getByLabel("Name", { exact: true }).fill("Wait of jobs");
  await page.keyboard.press("Enter");
  expect(Object.keys(await charts())).toContain("Wait of jobs");
});

test("an agent works in the draft while it is open, and each thing it did can be taken back", async () => {
  // The key of a program works for nobody in particular: it sees what is saved, and whoever edits sees what it drafts.
  const id = new URL(page.url()).pathname.split("/").at(-1);
  const answer = await fetch(`${vigie.base}/mcp`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "run_action", arguments: { name: "dashboards.draft", environment: ENVIRONMENT, arguments: { dashboard: id, steps: [{ add: { title: "Busiest routes", ask: { from: "requests", measure: "count", by: ["route"], top: 3 } }, why: "Where people are" }] } } } }) });
  const told = JSON.parse(((await answer.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text) as { data: { charts: { rows: unknown[] }[] } };
  expect(told).not.toHaveProperty("error");
  expect(told.data.charts[0]!.rows).toHaveLength(3);
  await page.locator('[data-id][aria-label="Busiest routes"]').waitFor();
  const block = page.getByRole("region", { name: "Claude" });
  await block.getByRole("button", { name: "Take back" }).click();
  expect(Object.keys(await charts())).not.toContain("Busiest routes");
  await undo().click();
  expect(Object.keys(await charts())).toContain("Busiest routes");
});

test("only what is saved is read, by everybody, and an older version comes back", async () => {
  await page.getByRole("button", { name: "Leave" }).click();
  await page.getByText("No chart yet").waitFor();
  await page.getByText("Draft", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Edit" }).click();
  await page.locator('[data-id][aria-label="Wait of jobs"]').waitFor();
  await page.getByRole("button", { name: "Save" }).click();
  await page.getByRole("link", { name: "Wait of jobs" }).waitFor();
  // Opened again on a slow line: its charts wait before the definitions have answered.
  await page.route("**/_serverFn/**", async (route) => { await new Promise((done) => setTimeout(done, 700)); await route.continue().catch(() => {}); });
  await page.reload();
  await page.getByRole("link", { name: "Wait of jobs" }).waitFor();
  await page.unroute("**/_serverFn/**");
  expect(complaintsOf(page)).toEqual([]);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Versions" }).click();
  await page.getByRole("list", { name: "Versions" }).getByRole("button").last().click();
  await page.getByRole("button", { name: "Use this version" }).click();
  await page.getByText("No chart yet").waitFor();
  expect(complaintsOf(page)).toEqual([]);
});

test("a dashboard that is gone says so, over the shape of one", async () => {
  const id = new URL(page.url()).pathname;
  await page.goto(page.url().replace(id, `${id}-not-any-more`));
  await page.getByText("This dashboard is gone").waitFor();
  await page.getByRole("link", { name: "All dashboards" }).click();
  await page.waitForURL(/\/dashboards(\?|$)/);
  expect(complaintsOf(page)).toEqual([]);
});
