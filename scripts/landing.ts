import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import { stillVigie } from "./pictures/vigie.ts";

/**
 * Takes the pictures of the landing: order 7781 whole, and every page of the menu without the menu. By night, twice their size.
 *
 *   CLICKHOUSE_URL=http://127.0.0.1:8123 bun scripts/landing.ts                all of them, after a build
 *   bun scripts/landing.ts --on http://localhost:5310 --at <ms> jobs web     these, on a demo that stays (scripts/pictures.ts --stay)
 */
const words = process.argv.slice(2);
const flag = (name: string) => { const at = words.indexOf(name); return at < 0 ? undefined : words.splice(at, 2)[1]; };
const [on, at, to] = [flag("--on"), flag("--at"), flag("--to") ?? join(import.meta.dir, "../site/public/shots")];

/** The customer of the story is one of those in trouble. */
const troisEcluses = async (page: Page) => {
  await page.locator("main").getByText("In trouble").first().click();
  await page.locator("main").getByText("Trois Écluses").first().click();
};
const PLACES: Record<string, { page: string; first?: (page: Page) => Promise<unknown> }> = {
  issues: { page: "/issues" },
  alerts: { page: "/alerts" },
  automations: { page: "/alerts/triggers" },
  logs: { page: "/logs" },
  traces: { page: "/traces" },
  explore: { page: "/explore" },
  dashboards: { page: "/dashboards" },
  services: { page: "/map" },
  jobs: { page: "/jobs" },
  releases: { page: "/services/releases" },
  web: { page: "/web" },
  flows: { page: "/flows/order-fulfilment" },
  customers: { page: "/customers", first: troisEcluses },
  status: { page: "/status-page" },
};
/** The room for a page on the landing, and the menu that is cut away. */
const WIDE = 1010, HIGH = 700;

const from = new Date();
from.setHours(14, 43, 0, 0);
const still = on ? { url: on, at: new Date(Number(at)), stop: async () => {} } : await stillVigie(from);
const browser = await chromium.launch({ channel: "chrome" });
const open = async (address: string, width: number, height: number) => {
  const context = await browser.newContext({ baseURL: still.url, viewport: { width, height }, deviceScaleFactor: 2, colorScheme: "dark", timezoneId: "Europe/Paris", locale: "en-GB", reducedMotion: "reduce" });
  await context.addInitScript(() => localStorage.setItem("vigie.theme", "dark"));
  const page = await context.newPage();
  await page.clock.setFixedTime(still.at);
  await page.goto(address);
  return page;
};
async function settled(page: Page, name: string) {
  await page.locator("h1, main").first().waitFor();
  await page.waitForFunction(() => !document.querySelector("[aria-busy=true], [data-waits]"), undefined, { timeout: 20_000 });
  await page.waitForTimeout(900);
  const wrong = await page.evaluate(() => /did not load|Vigie does not answer|Something went wrong|There is no page|is gone|Try again/.exec(document.querySelector("main")?.innerText ?? "")?.[0]);
  if (wrong) throw new Error(`${name}: the page says "${wrong}"`);
}
const empty = await browser.newPage();
async function keep(page: Page, name: string, clip?: { x: number; y: number; width: number; height: number }) {
  const png = await page.screenshot({ ...(clip && { clip }), caret: "hide" });
  // WebP by the browser itself, so that nothing has to be installed.
  const data = await empty.evaluate(async (address) => {
    const image = await createImageBitmap(await (await fetch(address)).blob()), canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality: 0.86 })).arrayBuffer());
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }, `data:image/png;base64,${png.toString("base64")}`);
  await Bun.write(join(to, `${name}.webp`), Buffer.from(data, "base64"));
  console.log(`${name}  ${Math.round((data.length * 3) / 4096)} KB`);
}

const failed: string[] = [];
const take = async (name: string, run: () => Promise<void>) => { if (!words.length || words.includes(name)) await run().catch((error: unknown) => { failed.push(name); console.log(`${name}  NOT TAKEN: ${error instanceof Error ? error.message.slice(0, 400) : String(error)}`); }); };
try {
  await take("order", async () => {
    const page = await open("/entities/order/order_7781", 1216, 760);
    await settled(page, "order");
    await keep(page, "order");
    await page.context().close();
  });
  for (const [name, { page: address, first }] of Object.entries(PLACES)) await take(name, async () => {
    const page = await open(address, 1280, HIGH);
    await settled(page, name);
    const menu = await page.evaluate(() => innerWidth - document.querySelector("main")!.getBoundingClientRect().width);
    await page.setViewportSize({ width: Math.round(menu + WIDE), height: HIGH });
    await first?.(page);
    await settled(page, name);
    await keep(page, name, { x: menu, y: 0, width: WIDE, height: HIGH });
    await page.context().close();
  });
} finally {
  await browser.close();
  await still.stop();
}
if (failed.length) process.exit(1);
