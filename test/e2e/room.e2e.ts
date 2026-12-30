/**
 * What stands beside a page takes room from it: with Ask open, every page lays itself out in what is left, and is as it was once it closes.
 * Every header of a chart, at the widths where its colours do not all fit: it stays one line, and its title is whole.
 * Needs CLICKHOUSE_URL, Chrome and `bun run build`. PLACES=/logs,/jobs opens only those.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { everywhere, inPrd, isOfOne, settled } from "./everywhere.ts";
import { looksOf } from "./looks.ts";
import { createOwner, type Running, start } from "./running.ts";

setDefaultTimeout(600_000);
const only = process.env.PLACES?.split(",");
const TABS = 4;

let vigie: Running;
let tabs: Page[];
let pages: string[];
beforeAll(async () => {
  vigie = await start({ hours: 6 });
  const page = await vigie.open({ colorScheme: "dark" });
  await createOwner(page, vigie.setupCode);
  const found = await everywhere(vigie, page, only?.every((place) => !isOfOne(place)));
  pages = [...found].filter(([route]) => !only || only.includes(route)).map(([, address]) => address);
  tabs = [page, ...(await Promise.all(Array.from({ length: TABS - 1 }, () => page.context().newPage())))];
});
afterAll(() => vigie?.stop());

/** Every page, a few at once: what is wrong with each. */
async function wrongOf(look: (page: Page, address: string) => Promise<string[]>) {
  const left = [...pages];
  const wrong: string[] = [];
  await Promise.all(tabs.map(async (tab) => {
    for (let address = left.shift(); address; address = left.shift()) wrong.push(...(await look(tab, address).catch((error: Error) => [error.message.split("\n")[0]!])).map((what) => `${address}: ${what}`));
  }));
  return wrong.toSorted();
}
const blocksOf = (page: Page) => page.locator("main [data-piece=block]").evaluateAll((all) => all.map((one) => { const { left, width } = one.getBoundingClientRect(); return `${Math.round(left)} ${Math.round(width)}`; }).join());

test("with Ask open a page has the room that is left, and all of it again after", async () => {
  expect(await wrongOf(async (page, address) => {
    const wrong: string[] = [];
    for (const width of [1440, 1180]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(inPrd(vigie, address));
      await settled(page);
      // Its address opens a dialog: nothing beside it is used before it closes.
      if (await page.getByRole("dialog").count()) return wrong;
      const was = await blocksOf(page);
      await page.evaluate(() => dispatchEvent(new CustomEvent("vigie:ask")));
      const panel = page.locator("aside[data-beside]");
      await panel.waitFor();
      await settled(page);
      const lookUnder = () => panel.evaluate((aside) => {
        const { left, top, bottom } = aside.getBoundingClientRect();
        const main = document.querySelector("main")!;
        const blocks = [...main.querySelectorAll("[data-piece=block]")].filter((one) => one.getBoundingClientRect().right > left).length;
        // Its bar keeps the whole window, over the panel.
        const tools = [...document.querySelectorAll("header")].find((one) => !one.closest("main, aside"))!.getBoundingClientRect();
        return [...(blocks ? [`${blocks} blocks go under it`] : []), ...(main.scrollWidth > main.clientWidth ? ["slides sideways"] : []), ...(tools.right < innerWidth - 24 || tools.bottom > top ? ["the bar is not over it"] : []), ...(bottom < innerHeight - 24 ? ["it does not go down to the end"] : [])];
      });
      // The page makes room with a movement too.
      let under = await lookUnder();
      for (let tries = 0; tries < 20 && under.length; tries++) {
        await page.waitForTimeout(200);
        under = await lookUnder();
      }
      const { outside, sideways } = await looksOf(page);
      wrong.push(...under.map((what) => `${width} ${what}`), ...outside.map((what) => `${width} outside: ${what}`), ...(sideways ? [`${width} the window slides`] : []));
      await panel.getByRole("button", { name: "Close" }).click();
      await panel.waitFor({ state: "detached" });
      // The room comes back with a movement, which takes longer on a slow machine.
      let isBack = false;
      for (let tries = 0; tries < 20 && !isBack; tries++) {
        await page.waitForTimeout(200);
        isBack = (await blocksOf(page)) === was;
      }
      if (!isBack) wrong.push(`${width} it did not come back`);
    }
    return wrong;
  })).toEqual([]);
});

test("a header with colours is one line, and they leave before its title gives a letter", async () => {
  expect(await wrongOf(async (page, address) => {
    const wrong: string[] = [];
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(inPrd(vigie, address));
    await settled(page);
    for (const width of [1440, 1300, 1190, 1000, 860, 700, 640]) {
      await page.setViewportSize({ width, height: 900 });
      await page.waitForTimeout(200);
      const said = await page.locator("main [data-piece=block]:has(:is([data-legend], [data-piece=chart])) > header").evaluateAll((all) => all.flatMap((head) => {
        const [box, title] = [head.getBoundingClientRect(), head.querySelector("h2")];
        if (!title || !box.width) return [];
        // Those that left are on a line of their place that is not drawn.
        const colours = [...head.querySelectorAll("[data-legend] > *, [data-aside] > * > *")].filter((one) => { const place = one.parentElement!.parentElement!.getBoundingClientRect(); const { width, top } = one.getBoundingClientRect(); return width > 0 && top < place.bottom; }).map((one) => one.getBoundingClientRect());
        const is = `"${title.textContent}"`;
        return [...(title.scrollWidth > title.clientWidth + 1 ? [`${is} is cut`] : []), ...(colours.some((one) => one.bottom > box.bottom || one.top < box.top || one.right > box.right) ? [`the colours of ${is} go out of it`] : []), ...(box.height > 48 ? [`${is} is ${box.height} px high`] : [])];
      }));
      wrong.push(...said.map((what) => `${width} ${what}`));
    }
    return wrong;
  })).toEqual([]);
});
