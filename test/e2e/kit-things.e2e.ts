/** The pieces that stand in most rows: they are used with the keys, they hold their longest names, and a form says what it refuses. */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { kitPage, type KitPage } from "./kit-page.ts";

// A machine that builds something else at the same time is slow, not wrong.
setDefaultTimeout(30_000);
let kit: KitPage;
let page: Page;
beforeAll(async () => {
  kit = await kitPage();
  page = await kit.browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(kit.base);
  await page.waitForSelector("[data-crop=things] ul");
}, 60_000);
afterAll(() => kit?.stop());

test("a list is one stop for Tab, then j, k and the arrows", async () => {
  const lines = page.getByRole("list", { name: "Same trouble" });
  expect(await lines.locator("[data-press][tabindex='0']").count()).toBe(1);
  await lines.locator("[data-press]").first().focus();
  const at = () => page.evaluate(() => [...document.activeElement!.closest("ul")!.querySelectorAll("[data-press]")].indexOf(document.activeElement!));
  await page.keyboard.press("j");
  await page.keyboard.press("ArrowDown");
  expect(await at()).toBe(2);
  await page.keyboard.press("ArrowDown");
  expect(await at()).toBe(2);
  await page.keyboard.press("k");
  await page.keyboard.press("Enter");
  expect(await lines.locator("[data-on]").innerText()).toContain("Orders wait");
  expect(await lines.locator("[data-press][tabindex='0']").count()).toBe(1);
});

test("the head of a group folds what is under it, by a press or by the keys, in a list and in a table", async () => {
  const blocked = page.getByRole("button", { name: "Blocked" });
  const under = page.getByRole("list", { name: "Blocked" });
  expect(await under.getByRole("button").count()).toBe(2);
  await blocked.focus();
  await page.keyboard.press("Enter");
  expect([await blocked.getAttribute("aria-expanded"), await under.count()]).toEqual(["false", 0]);
  // The keys are still on it, to open it again.
  await page.keyboard.press("Space");
  expect([await blocked.getAttribute("aria-expanded"), await under.getByRole("button").count()]).toEqual(["true", 2]);
  expect(await page.getByRole("list", { name: "Idle" }).count()).toBe(0);

  const table = page.getByRole("grid", { name: "Picked runs" });
  const all = await table.locator("[aria-selected]").count();
  await table.getByRole("button", { name: "Today" }).click();
  expect(await table.locator("[aria-selected]").count()).toBe(all - 5);
  await table.getByRole("button", { name: "Today" }).click();
  expect(await table.locator("[aria-selected]").count()).toBe(all);
});

test("the five actions, in their words and their order", async () => {
  await page.getByRole("list", { name: "Names" }).getByRole("button", { name: "More" }).first().click();
  await page.getByRole("menuitem").first().waitFor();
  expect(await page.getByRole("menuitem").allInnerTexts()).toEqual(["Open", "Only this", "Compare", "Alert me", "Add to a dashboard"]);
  await page.keyboard.press("Escape");
  await page.getByRole("menu").waitFor({ state: "detached" });
});

test("a copy is taken where the page is served in plain http too, where a browser has no clipboard to write to", async () => {
  const other = await kit.browser.newPage({ viewport: { width: 1440, height: 1000 } });
  const wrong: string[] = [];
  other.setDefaultTimeout(8_000);
  other.on("pageerror", (error) => wrong.push(error.message));
  // What would be copied is read on its way: the clipboard of who runs this test stays theirs.
  await other.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "clipboard", { get: () => undefined });
    addEventListener("copy", (event) => { const from = document.activeElement as HTMLTextAreaElement; document.documentElement.dataset.copied = from.value ?? ""; event.preventDefault(); }, true);
  });
  await other.goto(kit.base);
  const button = other.getByRole("button", { name: "Copy", exact: true }).first();
  await button.click();
  await other.waitForTimeout(300);
  expect(wrong).toEqual([]);
  expect(await other.locator("html").getAttribute("data-copied")).toContain("select id");
  expect(await other.getByRole("button", { name: "Copied" }).count()).toBe(1);
  // Nothing is left on the page, and who presses with the keys is still where they were.
  expect(await other.locator("textarea[aria-hidden]").count()).toBe(0);
  expect(await other.evaluate(() => document.activeElement?.textContent)).toBe("Copied");
  await other.close();
});

test("a form says what is missing, what was refused, and is not sent twice", async () => {
  await page.locator("[data-form=plain]").click();
  await page.getByRole("dialog").getByRole("button", { name: "Create key" }).click();
  expect(await page.getByRole("dialog").innerText()).toContain("Give it a name");
  await page.getByRole("dialog").getByRole("textbox").first().fill("CI");
  await page.keyboard.press("Enter");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.locator("[data-form=refused]").click();
  expect(await page.getByRole("dialog").getByRole("alert").innerText()).toBe("A key with this name exists already in Comptoir Lune");
  await page.getByRole("dialog").getByRole("button", { name: "Cancel" }).click();
  await page.locator("[data-form=working]").click();
  await page.getByRole("dialog").getByRole("textbox").first().fill("CI");
  await page.keyboard.press("Enter");
  expect(await page.getByRole("dialog").count()).toBe(1);
  await page.keyboard.press("Escape");
});

test("a limit is pulled by a hand and by the keys, and the scale stays still under it", async () => {
  const limit = page.getByRole("slider", { name: "Limit", exact: true });
  // A chart is drawn when somebody comes near.
  await page.locator("[data-crop=limits]").scrollIntoViewIfNeeded();
  await limit.scrollIntoViewIfNeeded();
  const { x, y, width, height } = (await limit.boundingBox())!;
  const top = await limit.getAttribute("aria-valuemax");
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2, y + height / 2 - 60, { steps: 4 });
  expect(await limit.getAttribute("aria-valuemax")).toBe(top);
  await page.mouse.up();
  const pulled = Number(await limit.getAttribute("aria-valuenow"));
  expect(pulled).toBeGreaterThan(6);
  await page.keyboard.press("ArrowDown");
  expect(Number(await limit.getAttribute("aria-valuenow"))).toBeLessThan(pulled);
  expect(await page.getByRole("button", { name: /^Limit ?(Over|Under)/ }).innerText()).toContain(await limit.getAttribute("aria-valuenow").then((value) => `${Number(value)}%`));
});

test("a row is moved by its grip and by the arrows, and the others make room", async () => {
  const names = () => page.getByRole("list", { name: "Parts" }).getByRole("listitem").evaluateAll((all) => all.map((one) => one.textContent!.slice(0, 8)));
  const grip = page.getByRole("button", { name: "Move Checkout" });
  await grip.scrollIntoViewIfNeeded();
  const { x, y } = (await grip.boundingBox())!;
  await page.mouse.move(x + 8, y + 8);
  await page.mouse.down();
  await page.mouse.move(x + 8, y + 100, { steps: 6 });
  await page.waitForTimeout(80);
  await page.mouse.up();
  await page.waitForTimeout(50);
  expect((await names())[2]).toBe("Checkout");
  await grip.focus();
  await page.keyboard.press("ArrowUp");
  expect((await names())[1]).toBe("Checkout");
  // Escape puts it back.
  const box = (await grip.boundingBox())!;
  await page.mouse.move(box.x + 8, box.y + 8);
  await page.mouse.down();
  await page.mouse.move(box.x + 8, box.y + 80, { steps: 4 });
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect((await names())[1]).toBe("Checkout");
});

test("a part of the question that is not a list opens on what sets it", async () => {
  await page.getByRole("button", { name: /^Limit ?(Over|Under)/ }).click();
  await page.getByRole("dialog", { name: "Limit" }).getByRole("textbox").fill("12");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Limit" }).waitFor({ state: "detached" });
  expect(await page.getByRole("button", { name: /^Limit ?(Over|Under)/ }).innerText()).toContain("Over 12%");
});

test.each([1440, 1100, 375])("at %i nothing leaves its place, and the lines of a list have one height", async (width) => {
  await page.setViewportSize({ width, height: 1000 });
  await page.waitForTimeout(150);
  const wrong = await page.evaluate(() => {
    const said: string[] = [];
    for (const list of document.querySelectorAll("[data-crop=things] ul, [data-crop=limits] ul[aria-label=Visits]")) {
      const lines = [...list.querySelectorAll<HTMLElement>("li > *")];
      const heights = new Set(lines.map((line) => Math.round(line.getBoundingClientRect().height)));
      if (heights.size > 1) said.push(`${list.getAttribute("aria-label")}: ${[...heights].join(", ")} px`);
      for (const line of lines) for (const part of line.children) if (part.getBoundingClientRect().right > line.getBoundingClientRect().right + 1) said.push(`out: ${part.textContent}`);
    }
    if (document.querySelector("main")!.scrollWidth > innerWidth) said.push("sideways");
    return said;
  });
  expect(wrong).toEqual([]);
});

describe("lanes, ticks, picked rows and dense lines", () => {
  let lanes: Page;
  const open = async (width: number) => {
    lanes = await kit.browser.newPage({ viewport: { width, height: 1000 } });
    await lanes.goto(`${kit.base}/#lanes`);
    await lanes.getByRole("grid", { name: "Picked runs" }).waitFor();
  };
  afterEach(() => lanes.close());

  test("rows are picked by the box, a stretch with Shift, by the keys, and Escape lets go of all", async () => {
    await open(1440);
    const table = lanes.getByRole("grid", { name: "Picked runs" });
    const title = () => lanes.getByRole("heading", { name: /picked/ }).innerText();
    const box = (id: string) => table.getByRole("checkbox", { name: `Pick ${id}`, exact: true });
    await box("order_7862").click();
    expect(await title()).toBe("1 picked");
    // One of the four between cannot be picked.
    await box("order_7857").click({ modifiers: ["Shift"] });
    expect(await title()).toBe("5 picked");
    await table.focus();
    await lanes.keyboard.press("Home");
    await lanes.keyboard.press("x");
    expect(await title()).toBe("4 picked");
    await lanes.keyboard.press("Escape");
    expect(await title()).toBe("By day, and picked");
    await table.getByRole("checkbox", { name: "Pick every row of the page" }).click();
    expect(await title()).toBe("20 picked");
  });

  test("a try is read by a press or by the keys, and the ones that are planned are not", async () => {
    await open(1440);
    const tries = lanes.getByRole("list", { name: "Tries" });
    await tries.getByRole("button", { name: /Try 1/ }).click();
    await lanes.keyboard.press("j");
    await lanes.keyboard.press("Enter");
    expect(await tries.locator("[aria-pressed=true]").innerText()).toContain("Try 2");
    expect(await tries.getByRole("button", { name: /Try 4/ }).count()).toBe(0);
  });

  test("a fact is pressed by its line or by the keys, and its page by its value", async () => {
    await open(1440);
    const facts = lanes.getByRole("region", { name: "Fields" }).locator("[data-piece=pairs]");
    await facts.getByRole("button", { name: /http.route/ }).click();
    await lanes.keyboard.press("j");
    await lanes.keyboard.press("Enter");
    expect(await lanes.getByRole("region", { name: "Fields" }).locator("h2").locator("..").innerText()).toContain("account.id");
    expect(await facts.getByRole("link").getAttribute("href")).toContain("acc_8f21");
  });

  test("a search is drawn where it is typed", async () => {
    await open(1440);
    const search = lanes.getByRole("textbox", { name: "Find a line" });
    const [typed, drawn] = await Promise.all([search.evaluate((one: HTMLInputElement) => { const { font, letterSpacing, color } = getComputedStyle(one); return { font, letterSpacing, color, at: one.getBoundingClientRect().left }; }), search.locator("+ code").evaluate((one) => { const { font, letterSpacing } = getComputedStyle(one); return { font, letterSpacing, at: one.getBoundingClientRect().left }; })]);
    expect(drawn).toEqual({ font: typed.font, letterSpacing: typed.letterSpacing, at: typed.at });
    expect(typed.color).toBe("rgba(0, 0, 0, 0)");
  });

  test("ticks are one stop for Tab, and the row that is reached in a long list is whole", async () => {
    await open(1440);
    const narrow = lanes.getByRole("group", { name: "Show only" });
    expect(await narrow.locator("[data-press][tabindex='0']").count()).toBe(1);
    await narrow.getByRole("checkbox", { name: /warn/ }).click();
    await lanes.keyboard.press("k");
    await lanes.keyboard.press("Space");
    expect(await narrow.getByRole("checkbox", { checked: true }).allInnerTexts()).toEqual([expect.stringContaining("warn")]);
    const lines = lanes.getByRole("grid", { name: "Log lines" });
    await lines.focus();
    for (let i = 0; i < 40; i++) await lanes.keyboard.press("j");
    await lanes.waitForTimeout(100);
    const [list, row] = [(await lines.boundingBox())!, (await lines.locator("[aria-selected=true]").boundingBox())!];
    expect(row.y).toBeGreaterThanOrEqual(list.y - 1);
    expect(row.y + row.height).toBeLessThanOrEqual(list.y + list.height + 1);
  });

  // The fields of a line stand last, and scroll alone: a value has as many lines as it needs.
  test.each([1440, 768, 375])("at %i each piece waits at the place it will have", async (width) => {
    await open(width);
    await lanes.waitForTimeout(500);
    const boxes = () => lanes.evaluate(() => [...document.querySelectorAll<HTMLElement>("main [data-piece]")].filter((one) => !one.closest("[aria-label='What a line holds']")).map((one) => { const { top, height } = one.getBoundingClientRect(); return `${one.dataset.piece} ${Math.round(top)} ${Math.round(height)}`; }));
    const there = await boxes();
    await lanes.getByRole("radio", { name: "Waiting" }).click();
    await lanes.waitForTimeout(300);
    expect(await boxes()).toEqual(there);
    expect(await lanes.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});

test("at any width a path is cut to letters of its start and its last part, or to its last part alone", async () => {
  const cell = page.getByRole("grid", { name: "Names" }).getByRole("gridcell").filter({ has: page.locator("[data-cut][data-name]") }).first();
  const seen = await cell.evaluate((element) => {
    const [whole, box] = [element.querySelector<HTMLElement>("[data-cut]")!, element as HTMLElement];
    const [start, mark, end] = [...whole.children] as HTMLElement[];
    [start!.textContent, mark!.textContent, end!.textContent] = ["/products", "/", ":slug"];
    for (const [name, value] of [["--letters", 6], ["--least", 3], ["--between", 1]] as const) whole.style.setProperty(name, String(value));
    const letter = mark!.getBoundingClientRect().width;
    return Array.from({ length: 75 }, (_, i) => {
      box.style.cssText = `box-sizing: content-box; padding: 0; width: ${30 + i * 2}px`;
      const wide = (one: HTMLElement) => one.getBoundingClientRect().width;
      const isCut = start!.scrollWidth > start!.clientWidth + 1;
      const kept = Math.round((wide(start!) - 0.5) / letter);
      return (isCut ? (wide(start!) < 1 ? "" : `${"/products".slice(0, kept - 1)}…`) : "/products") + (wide(mark!) < 1 ? "" : "/") + (end!.scrollWidth > end!.clientWidth + 1 ? ":…" : ":slug");
    });
  });
  expect([...new Set(seen)]).toEqual([":…", ":slug", "/p…/:slug", "/pr…/:slug", "/pro…/:slug", "/prod…/:slug", "/produ…/:slug", "/produc…/:slug", "/products/:slug"]);
});
