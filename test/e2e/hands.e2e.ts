/**
 * Vigie without a mouse, and without eyes: what has the focus keeps it, what closes gives it back, the main tasks are done
 * with the keys alone, and every page says its names. In real Chrome, or with BROWSER=webkit and BROWSER=firefox.
 * Needs CLICKHOUSE_URL and `bun run build`.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page, Route } from "playwright-core";
import { ENGINE } from "./browser.ts";
import { everywhere, inPrd, settled } from "./everywhere.ts";
import { createOwner, type Running, start } from "./running.ts";

setDefaultTimeout(60_000);
let vigie: Running;
let page: Page;
/** The page of an issue, and one of a dashboard. */
let issue = "";
let board = "";
beforeAll(async () => {
  vigie = await start({ hours: 6 });
  page = await vigie.open();
  page.setDefaultTimeout(12_000);
  await createOwner(page, vigie.setupCode);
  const firstOf = async (list: string, is: RegExp) => {
    await visit(list);
    const first = page.locator("main").getByRole("link").filter({ hasText: /./ });
    const links = await first.evaluateAll((all) => all.map((one) => (one as HTMLAnchorElement).pathname));
    const found = links.find((path) => is.test(path));
    if (found) return found;
    await type("j", "Enter");
    await page.waitForURL(is);
    return new URL(page.url()).pathname;
  };
  issue = await firstOf("/issues", /\/issues\/\w+/);
  board = await firstOf("/dashboards", /\/dashboards\/(?!pages)[\w-]+/);
  if (process.env.SHOW) console.log({ issue, board });
}, 240_000);
afterAll(() => vigie?.stop());

async function visit(address: string, on = page) {
  await on.goto(inPrd(vigie, address));
  await settled(on);
}
const type = async (...keys: string[]) => { for (const key of keys) { await page.keyboard.press(key); await page.waitForTimeout(120); } };
/** What has the focus, as a screen reader names it. In a list, the row one is on. */
const here = () => page.evaluate(() => {
  const at = document.activeElement;
  if (!at || at === document.body) return "nothing";
  const row = document.getElementById(at.getAttribute("aria-activedescendant") ?? "");
  return (row?.textContent || at.getAttribute("aria-label") || at.textContent || "").replaceAll(/\s+/g, " ").trim();
});
const more = () => page.locator("header").getByRole("button", { name: "More" }).first();
const menu = () => page.getByRole("menu");
/** The files of the menus, which come after the page. */
const MENUS = /\/popups-[\w-]+\.(js|css)/;

test("the button of a menu stays the one that has the focus when the menus come late", async () => {
  await page.route(MENUS, async (route) => { await Bun.sleep(1_500); await route.continue(); });
  await visit(issue);
  await more().focus();
  const button = await more().elementHandle();
  await page.waitForTimeout(2_000);
  expect(await button!.evaluate((one) => one === document.activeElement)).toBe(true);
  await type("Enter");
  await menu().waitFor();
  await type("Escape");
  expect(await here()).toBe("More");
  await page.unroute(MENUS);
});

test("menus that did not come are asked for again by the next press, and look like themselves", async () => {
  const dressed = () => menu().evaluate((one) => getComputedStyle(one).boxShadow);
  await visit(issue);
  await more().click();
  await menu().waitFor();
  const usual = await dressed();
  await page.route(MENUS, (route) => route.abort());
  await visit(issue);
  await more().click();
  await page.waitForTimeout(400);
  expect(await menu().count()).toBe(0);
  await page.unroute(MENUS);
  await more().click();
  await menu().waitFor();
  expect(await dressed()).toBe(usual);
});

test("a dialog gives the focus back: to its button, also in Safari, where a pointer gives none, and to the menu it came from", async () => {
  await visit("/settings/people");
  const invite = page.getByRole("button", { name: "Invite" });
  for (const open of [() => invite.click(), async () => { await invite.focus(); await type("Enter"); }]) {
    await open();
    await page.getByRole("dialog").waitFor();
    await type("Escape");
    await page.waitForTimeout(200);
    expect(await here()).toBe("Invite");
  }
  await visit(board);
  await more().click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await page.getByRole("dialog").waitFor();
  await type("Escape");
  await page.waitForTimeout(200);
  expect(await here()).toBe("More");
});

test("on a phone, the menu of the app and what comes over a list say their name", async () => {
  await page.setViewportSize({ width: 375, height: 812 });
  try {
    await visit("/logs");
    await page.getByRole("button", { name: "Menu", exact: true }).click();
    await page.getByRole("dialog", { name: "Menu", exact: true }).waitFor();
    await type("Escape");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    expect(await here()).toBe("Menu");
    await page.getByRole("grid", { name: "Lines" }).getByRole("row").nth(2).click();
    await page.getByRole("dialog", { name: "This line", exact: true }).waitFor();
  } finally {
    await page.setViewportSize({ width: 1440, height: 900 });
  }
});

test("from an issue to what broke, with the keys alone", async () => {
  await visit("/");
  await type("g", "i");
  await page.waitForURL(/\/issues/);
  await settled(page);
  // One that a request or a job met: some come from elsewhere, and have neither.
  const opens = page.getByRole("link", { name: /^Open (trace|run)$/ });
  for (let down = 1; down < 9 && !(await opens.count()); down++) {
    await visit("/issues");
    await type(...Array<string>(down).fill("j"), "Enter");
    await page.waitForURL(/\/issues\/\w+/);
    await settled(page);
  }
  const seen: string[] = [];
  while (!/^Open (trace|run)$/.test(seen.at(-1) ?? "") && seen.length < 30) { await type(ENGINE === "webkit" ? "Alt+Tab" : "Tab"); seen.push(await here()); }
  expect(seen.at(-1)).toMatch(/^Open (trace|run)$/);
  await type("Enter");
  await page.waitForURL(/\/(traces|jobs\/runs)\//);
});

test("a line in the logs, found and opened", async () => {
  await visit("/logs");
  await type("/");
  await page.keyboard.type("GET");
  await page.waitForURL(/q=GET/);
  // The lines of before stay until those of the search are there.
  await page.waitForFunction(() => document.querySelector("main [aria-label=Lines] [role=row][id]")?.textContent?.includes("GET"));
  await type("Escape", "j");
  expect(await here()).toContain("GET");
  // It opens over the list, the keys go on to the next line, and Escape closes it. None of the heads is a stop.
  const line = page.getByRole("region", { name: "This line" });
  await type("Enter");
  const first = await line.getByRole("time").or(line.locator("time")).first().innerText();
  await type("j");
  await page.waitForFunction((was) => document.querySelector("[aria-label='This line'] time")?.textContent !== was, first);
  await type("Escape");
  await line.waitFor({ state: "detached" });
  await type("Tab");
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("[role=columnheader]")))).toBe(false);
});

test("any value of a line is pressed: only the lines that have it stay, the line stays open, and Back undoes the last one", async () => {
  await visit("/logs?q=kind:request");
  const line = page.getByRole("region", { name: "This line" });
  const lines = page.locator("main [aria-label=Lines] [role=row][id]");
  const fieldOf = (name: string) => line.locator("[data-piece=field]", { has: page.locator(`[title="${name}"]`) });
  const valueOf = async (name: string) => (await fieldOf(name).locator("[data-press]").innerText()).trim();
  const asked = () => new URL(page.url()).searchParams.get("q") ?? "";
  const chips = () => page.getByRole("region", { name: "Lines" }).getByRole("button", { name: /^Stop showing only/ }).count();
  await lines.filter({ hasText: "user=" }).first().click();
  // Who it was for is on one line until somebody opens it.
  const who = line.getByRole("group", { name: "Fields" }).getByRole("button", { name: /^Customer/ });
  await who.waitFor();
  if ((await who.getAttribute("aria-expanded")) === "false") await who.click();
  const [user, account, when] = [await valueOf("user.id"), await valueOf("workspace.accountId"), await line.locator("time").innerText()];
  const before = await chips();

  await fieldOf("user.id").locator("[data-press]").click();
  await page.waitForFunction(() => new URL(location.href).searchParams.get("q")?.includes("user.id"));
  await page.waitForFunction((id) => [...document.querySelectorAll("main [aria-label=Lines] [role=row][id]")].every((row) => row.textContent!.includes(id)), user);
  expect(await lines.count()).toBeGreaterThan(0);
  expect(await line.locator("time").innerText()).toBe(when);
  expect(await chips()).toBe(before + 1);

  // One that only the app knows, with the keys.
  await fieldOf("workspace.accountId").locator("[data-press]").focus();
  await type("Enter");
  await page.waitForFunction(() => new URL(location.href).searchParams.get("q")?.includes("workspace.accountId"));
  expect(asked()).toContain(account);
  expect(await chips()).toBe(before + 2);
  expect(await line.locator("time").innerText()).toBe(when);
  expect(await fieldOf("workspace.accountId").locator("[data-press]").getAttribute("aria-pressed")).toBe("true");

  await page.goBack();
  await page.waitForFunction(() => !new URL(location.href).searchParams.get("q")?.includes("workspace.accountId"));
  expect(asked()).toContain("user.id");
  expect(await line.locator("time").innerText()).toBe(when);
  // The same value again: it was its own filter.
  await fieldOf("user.id").locator("[data-press]").click();
  await page.waitForFunction(() => !new URL(location.href).searchParams.get("q")?.includes("user.id"));
  expect(await line.locator("time").innerText()).toBe(when);
});

test("far down a list, the row that is reached is in sight", async () => {
  await visit("/traces");
  const list = page.getByRole("grid", { name: "Traces", exact: true });
  await list.locator("[role=row][id]").first().waitFor();
  await list.focus();
  for (let i = 0; i < 30; i++) await type("j");
  // The address follows each step, and the place of the list is not to be the one of the step before.
  await page.waitForTimeout(400);
  expect(await list.evaluate((all) => { const [box, row] = [all.getBoundingClientRect(), all.querySelector("[aria-selected=true]")!.getBoundingClientRect()]; return row.top >= box.top && row.bottom <= box.bottom + 1; })).toBe(true);
});

test("a dashboard, changed without a mouse", async () => {
  await visit(board);
  if (!(await page.getByRole("button", { name: "Edit" }).count())) return;
  await type("e");
  const charts = page.getByRole("application", { name: "Charts" });
  await charts.waitFor();
  expect(await here()).not.toBe("nothing");
  expect(await charts.evaluate((one) => one === document.activeElement)).toBe(true);
  await type("ArrowRight");
  await type("Shift+?");
  await page.getByRole("dialog", { name: "Keyboard" }).getByText("Resize it").waitFor();
  await type("Escape");
  expect(await charts.evaluate((one) => one === document.activeElement)).toBe(true);
  await page.getByRole("button", { name: "Leave" }).focus();
  await type("Enter");
  await charts.waitFor({ state: "detached" });
  await page.waitForTimeout(200);
  expect(await here()).not.toBe("nothing");
});

test("on a phone the list under the steps of a flow keeps its rows", async () => {
  await page.setViewportSize({ width: 375, height: 812 });
  await visit("/flows/order-fulfilment");
  const list = page.locator("main [data-list] > [data-piece=table]").last();
  expect((await list.boundingBox())!.height).toBeGreaterThan(300);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("where the steps of a flow have less room, the last part of each name stays", async () => {
  await page.setViewportSize({ width: 934, height: 900 });
  await visit("/flows/order-fulfilment");
  const lost = await page.locator("[data-piece=reached] [data-line]").evaluateAll((lines) => lines.filter((line) => {
    const end = line.querySelector("[data-cut]")?.lastElementChild ?? line.firstElementChild!;
    return end.getBoundingClientRect().right > line.getBoundingClientRect().right + 1;
  }).map((line) => line.textContent));
  expect(lost).toEqual([]);
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("the steps of one order leave no empty cell, on one line or on two", async () => {
  // This project has no list of its orders: one is opened from its flow.
  await visit("/flows/order-fulfilment");
  await type("j", "Enter");
  await page.waitForURL(/\/flows\/order-fulfilment\/\w+/);
  await page.locator("[data-piece=stages] button").first().waitFor();
  for (const width of [1100, 800]) {
    await page.setViewportSize({ width, height: 900 });
    const room = await page.locator("[data-piece=stages]").evaluate((strip) => strip.getBoundingClientRect().right - strip.lastElementChild!.getBoundingClientRect().right);
    expect(room).toBeLessThan(2);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("the menu of a figure on a dashboard opens under the mouse: how it moved gives it its place", async () => {
  await visit(board);
  const tile = page.locator('[data-piece="ticker"]').filter({ has: page.getByRole("button", { name: /^More/ }) }).first();
  await tile.hover({ position: { x: 24, y: 24 } });
  // A press goes to what is on top: Playwright refuses one that something else would take.
  await tile.getByRole("button", { name: /^More/ }).click({ timeout: 4_000 });
  await menu().waitFor();
  await type("Escape");
});

test("Enter that is held, or pressed again before the answer, asks once", async () => {
  await visit("/dashboards");
  await page.getByRole("button", { name: "New dashboard" }).click();
  await page.getByRole("dialog").getByLabel("Name").fill("Once only");
  let sent = 0;
  const slowly = async (route: Route) => {
    if (route.request().postData()?.includes("Once only")) { sent++; await page.waitForTimeout(600); }
    await route.fallback();
  };
  await page.route(/\/_serverFn\//, slowly);
  // Twice before the page is drawn again: what is on screen cannot know yet that it was sent.
  await page.evaluate(() => { for (let i = 0; i < 2; i++) document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); });
  for (let i = 0; i < 6; i++) await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/dashboards\/\w+/);
  await page.unroute(/\/_serverFn\//, slowly);
  expect(sent).toBe(1);
});

/** Tab until one is on what is called so. */
async function tabTo(name: RegExp, most = 60) {
  const seen: string[] = [];
  do { await type(ENGINE === "webkit" ? "Alt+Tab" : "Tab"); seen.push(await here()); } while (!name.test(seen.at(-1)!) && seen.length < most);
  // All of them are said when it is not there: which it was on tells why.
  expect(name.test(seen.at(-1)!) ? "" : `${page.url()}: ${seen.join(" | ")}`).toBe("");
}

test("from a blocked queue to the run that blocks it", async () => {
  await visit("/jobs");
  await tabTo(/^Open run$/);
  await type("Enter");
  await page.waitForURL(/\/jobs\/runs\//);
  await settled(page);
  expect(await page.locator("header").filter({ hasText: /Blocked by/ }).count()).toBeGreaterThan(0);
  // The keys go on in the page, not from the top of the menu.
  await type(ENGINE === "webkit" ? "Alt+Tab" : "Tab");
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest("main")))).toBe(true);
});

test("an alert, made from nothing", async () => {
  await visit("/alerts/new");
  await type("Tab", "Enter");
  await tabTo(/^Limit\s?\S/);
  await type("Enter");
  await page.waitForTimeout(200);
  await type("Escape");
  await tabTo(/^Limit$/);
  const limit = page.getByRole("slider", { name: "Limit", exact: true });
  const before = await limit.getAttribute("aria-valuenow");
  await type("ArrowUp", "ArrowUp");
  expect(await limit.getAttribute("aria-valuenow")).not.toBe(before);
  await page.locator("header").getByRole("button", { name: "Turn on" }).waitFor();
  while ((await here()) !== "Turn on") await type(ENGINE === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
  await type("Enter");
  await page.waitForURL(/\/alerts\/(?!new)[\w-]+/);
});

test("a chart says its figures before it says a moment", async () => {
  await visit("/logs");
  const chart = page.getByRole("slider").first();
  const says = () => chart.getAttribute("aria-valuetext");
  expect(await says()).toMatch(/^All [\d.,]+/);
  await chart.focus();
  await type("ArrowLeft");
  expect(await says()).toMatch(/^\d\d:\d\d/);
});

test("Live moves the page and says nothing", async () => {
  await page.goto(`${inPrd(vigie, "/logs")}&live=true`);
  await settled(page);
  const said = await page.evaluate(() => new Promise<string[]>((done) => {
    const heard: string[] = [];
    const LOUD = "[aria-live], [role=status], [role=alert], [role=log]";
    new MutationObserver((all) => {
      for (const { target, addedNodes } of all) for (const node of [target, ...addedNodes]) {
        const loud = (node instanceof Element ? node : node.parentElement)?.closest(LOUD);
        if (loud?.textContent) heard.push(loud.textContent.slice(0, 80));
      }
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
    setTimeout(() => done(heard), 5_000);
  }));
  expect(said).toEqual([]);
}, 30_000);

// The rules are about what is written in the page, the same in the three browsers.
test.skipIf(ENGINE !== "chrome")("every place, by the rules of axe: nothing serious", async () => {
  const wrong: Record<string, string[]> = {};
  const all = [...(await everywhere(vigie, page))].entries().toArray();
  const { cookies } = await page.context().storageState();
  await Promise.all([0, 1, 2].map(async (lane) => {
    const one = await vigie.open({ bypassCSP: true, storageState: { cookies, origins: [] } });
    for (const [nth, [route, address]] of all) {
      if (nth % 3 !== lane) continue;
      await visit(address, one);
      await one.addScriptTag({ path: require.resolve("axe-core/axe.min.js") });
      const found = await one.evaluate(async () => {
        const { violations } = await (globalThis as unknown as { axe: { run(on: Document): Promise<{ violations: { id: string; impact: string; nodes: { html: string }[] }[] }> } }).axe.run(document);
        return violations.filter(({ impact }) => impact === "serious" || impact === "critical").flatMap(({ id, nodes }) => nodes.slice(0, 3).map(({ html }) => `${id}: ${html.slice(0, 160)}`));
      });
      // A page that failed breaks no rule: it has nothing to say.
      if (await one.getByText("This page failed").count()) found.push("This page failed");
      if (found.length) wrong[route] = found;
    }
    await one.context().close();
  }));
  expect(wrong).toEqual({});
}, 300_000);
