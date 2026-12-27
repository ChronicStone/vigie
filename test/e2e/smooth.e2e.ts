/** A hundred charts waiting and arriving without a jerk. It measures the machine too, one that draws without a graphics card misses images by itself, so it runs with `bun run test:speed` and not in CI. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Page } from "playwright-core";
import { kitPage, type KitPage } from "./kit-page.ts";

let kit: KitPage;
beforeAll(async () => { kit = await kitPage(); }, 60_000);
afterAll(() => kit?.stop());

/** Images a second while `act` happens, with a processor four times slower. */
async function pace(page: Page, act: () => Promise<unknown>, ms: number) {
  const session = await page.context().newCDPSession(page);
  await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
  await page.evaluate(() => {
    const kept = window as unknown as { frames: number[] };
    kept.frames = [];
    const mark = (at: number) => { kept.frames.push(at); requestAnimationFrame(mark); };
    requestAnimationFrame(mark);
  });
  await act();
  await page.waitForTimeout(ms);
  const gaps = await page.evaluate(() => { const { frames } = window as unknown as { frames: number[] }; return frames.slice(1).map((at, i) => at - frames[i]!); });
  await session.send("Emulation.setCPUThrottlingRate", { rate: 1 });
  return { rate: 1000 / (gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length), worst: Math.max(...gaps), gaps };
}

describe("a hundred charts, four times slower", () => {
  test("60 images a second while they wait, and while they arrive", async () => {
    const page = await kit.browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.goto(`${kit.base}/#hundred`);
    await page.waitForSelector("main");
    await page.evaluate(() => document.fonts.ready.then(() => new Promise((done) => setTimeout(done, 400))));
    const waits = await pace(page, async () => {}, 1500);
    const arrive = await pace(page, () => page.evaluate(() => [...document.querySelectorAll("button, label, [role=radio]")].find((one) => one.textContent === "There")!.dispatchEvent(new MouseEvent("click", { bubbles: true }))), 1500);
    // Two pauses are allowed, when the hundred answers are put on the page. Then it does not miss one image.
    const missed = arrive.gaps.filter((gap) => gap > 25).map(Math.round);
    console.log(`waiting ${waits.rate.toFixed(1)} a second, worst ${waits.worst.toFixed(0)} ms; arriving ${arrive.rate.toFixed(1)}, worst ${arrive.worst.toFixed(0)} ms, pauses ${missed.join(" ")}`);
    expect(waits.rate).toBeGreaterThan(58);
    expect(missed.length).toBeLessThanOrEqual(2);
    expect(arrive.worst).toBeLessThan(900);
    await page.close();
  }, 60_000);
});
