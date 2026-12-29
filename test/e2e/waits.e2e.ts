/** Waiting and arriving, for every piece of the kit, in a real browser: the page is /kit. */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { kitPage, type KitPage } from "./kit-page.ts";

// A machine that builds something else at the same time is slow, not wrong.
setDefaultTimeout(30_000);
let kit: KitPage;
beforeAll(async () => { kit = await kitPage(); }, 60_000);
afterAll(() => kit?.stop());

const open = async (part: string, options: Parameters<KitPage["browser"]["newPage"]>[0] = {}) => {
  const page = await kit.browser.newPage({ viewport: { width: 1440, height: 2400 }, ...options });
  await page.goto(`${kit.base}/#${part}`);
  await page.waitForSelector("main");
  await page.evaluate(() => document.fonts.ready.then(() => new Promise((done) => setTimeout(done, 400))));
  return page;
};
const PIECES = ["figures", "chart", "bars", "table", "timeline", "measure", "pairs", "runs", "code", "channels"];

/** Where the piece stands, and where each word it already says is. */
const standOf = (page: Page, moment: string) => page.evaluate((name) => {
  const box = document.querySelector(`[data-moment="${name}"]`)!;
  const from = box.getBoundingClientRect();
  const words: Record<string, number[]> = {};
  const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const text = node.textContent!.trim();
    const range = document.createRange();
    range.selectNodeContents(node);
    const { left, top, width } = range.getBoundingClientRect();
    // What only a screen reader says stands nowhere.
    if (text && width > 1) words[text] ??= [Math.round(left - from.left), Math.round(top - from.top)];
  }
  return { height: Math.round(from.height), words };
}, moment);

describe("waiting", () => {
  // The second wait knows how many rows there were.
  test("nothing moves by a pixel when the answer comes", async () => {
    const page = await open("moments");
    await page.reload();
    await page.waitForTimeout(600);
    const moved: string[] = [];
    for (const piece of PIECES) {
      const [waits, there] = [await standOf(page, `${piece} waits`), await standOf(page, `${piece} there`)];
      if (waits.height !== there.height && piece !== "code") moved.push(`${piece}: ${waits.height} px high, then ${there.height}`);
      for (const [text, at] of Object.entries(waits.words)) if (there.words[text] === undefined || String(there.words[text]) !== String(at)) moved.push(`${piece}: "${text}" at ${at}, then at ${there.words[text]}`);
    }
    expect(moved).toEqual([]);
    await page.close();
  }, 30_000);

  test("an answer within 120 ms shows no empty place, and what is known shows at once", async () => {
    const page = await open("moments");
    const seen = await page.evaluate(() => {
      const holes = [...document.querySelectorAll<HTMLElement>('[data-moment$="waits"] [data-wait]')];
      // It is over already: once more, from its start.
      for (const hole of holes) hole.style.animation = "none";
      void document.body.offsetWidth;
      for (const hole of holes) hole.style.animation = "";
      return holes.flatMap((hole) => hole.getAnimations().map((one) => { one.pause(); one.currentTime = 119; return Number(getComputedStyle(hole).opacity); }));
    });
    expect(seen.length).toBeGreaterThan(20);
    expect(Math.max(...seen)).toBe(0);
    expect(Object.keys((await standOf(page, "figures waits")).words)).toEqual(["Orders paid", "Response time"]);
    await page.close();
  }, 30_000);
});

/** Every effect that runs while everything arrives, and what each one touches. */
const effectsOf = (page: Page) => page.evaluate(async () => {
  const found = new Set<string>();
  const ends: number[] = [];
  [...document.querySelectorAll("button")].find((one) => one.textContent === "Play all")!.click();
  const until = performance.now() + 1700;
  while (performance.now() < until) {
    await new Promise(requestAnimationFrame);
    for (const one of document.getAnimations()) {
      const effect = one.effect as KeyframeEffect;
      for (const frame of effect.getKeyframes()) for (const name of Object.keys(frame)) if (!["offset", "easing", "composite", "computedOffset"].includes(name)) found.add(name);
      const end = Number(effect.getComputedTiming().endTime);
      if (effect.target?.closest("[data-arrives]") && Number.isFinite(end)) ends.push(end);
    }
  }
  return { found: [...found].toSorted(), last: Math.max(0, ...ends), left: document.querySelectorAll("[data-arrives], [data-head]").length };
});

describe("arriving", () => {
  test("only transform, opacity and clip-path, all of it within 320 ms, and no trace is left", async () => {
    const page = await open("moments");
    const { found, last, left } = await effectsOf(page);
    expect(found).toEqual(["clipPath", "opacity", "transform"]);
    expect(last).toBeGreaterThan(0);
    expect(last).toBeLessThanOrEqual(320);
    expect(left).toBe(0);
    await page.close();
  }, 30_000);

  test("with reduced motion everything is simply there", async () => {
    const page = await open("moments", { reducedMotion: "reduce" });
    const { last } = await effectsOf(page);
    expect(last).toBe(0);
    expect(await page.evaluate(() => document.getAnimations().filter((one) => one.playState === "running").length)).toBe(0);
    await page.close();
  }, 30_000);

  test("one light for a whole page, and out of sight nothing runs", async () => {
    const page = await open("hundred", { viewport: { width: 1440, height: 900 } });
    const running = () => page.evaluate(() => document.getAnimations().filter((one) => one.playState === "running").map((one) => { const { top, bottom } = (one.effect as KeyframeEffect).target!.getBoundingClientRect(); return { top, bottom }; }));
    expect(await page.locator("[data-light]").count()).toBeGreaterThan(8);
    for (const slid of [0, 4000]) {
      await page.locator("[data-light]").last().evaluate((_, by) => (document.scrollingElement!.scrollHeight > innerHeight ? document.scrollingElement! : document.querySelector("main")!).scrollTo(0, by), slid);
      await page.waitForTimeout(400);
      const [light, ...others] = await running();
      expect(others).toEqual([]);
      expect(light!.top).toBeLessThan(900);
      expect(light!.bottom).toBeGreaterThan(0);
    }
    await page.close();
  }, 30_000);
});
