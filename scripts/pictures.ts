import { join } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import { SHOTS, type Shot } from "./pictures/shots.ts";
import { type Still, stillVigie } from "./pictures/vigie.ts";

/**
 * Takes every picture of the docs in one go: the demo shop of Vigie, at one moment, by night and by day, whole, cut to what the page talks about, and on a phone.
 *
 *   CLICKHOUSE_URL=http://127.0.0.1:8123 bun scripts/pictures.ts            all of them, after a build
 *   … bun scripts/pictures.ts jobs incident                                  these
 *   … bun scripts/pictures.ts --stay                                         fills the demo, says where it is, and waits
 *   bun scripts/pictures.ts --on http://localhost:5310 --at <ms> --to /tmp/x      on one that stays, elsewhere than in the site
 *
 * It prints what can be read in each picture. Read it beside the words of the page, and beside the words that stand for the picture.
 */
const root = join(import.meta.dir, "..");
const words = process.argv.slice(2);
const flag = (name: string) => { const at = words.indexOf(name); return at < 0 ? undefined : words.splice(at, 2)[1]; };
const has = (name: string) => { const at = words.indexOf(name); return at >= 0 && Boolean(words.splice(at, 1)); };
const [on, at, to] = [flag("--on"), flag("--at"), flag("--to") ?? join(root, "site/public/screens")];
const [stays, asBuilt] = [has("--stay"), has("--as-built")];
const unknown = words.filter((name) => !SHOTS.some((shot) => shot.name === name));
if (unknown.length) throw new Error(`No picture is called ${unknown.join(", ")}. There are ${SHOTS.map(({ name }) => name).join(", ")}.`);
const wanted = SHOTS.filter(({ name }) => !words.length || words.includes(name));

const SIZES = join(root, "site/app/lib/screens.json");
/** Where a person's choice of day or night is kept (web/src/shell/theme.ts). */
const KEY = "vigie.theme";
const PHONE = 375;
/** As wide as the column of the docs, so that what is read there has its real size. */
const WIDE = 780;
type Size = [width: number, height: number];
type Box = { x: number; y: number; width: number; height: number };

/** WebP by the browser itself, so that nothing has to be installed. On an empty page: those of Vigie may not read an address of data. */
async function webp(empty: Page, png: Buffer) {
  const data = await empty.evaluate(async (address) => {
    const image = await createImageBitmap(await (await fetch(address)).blob());
    const canvas = new OffscreenCanvas(image.width, image.height);
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: "image/webp", quality: 0.92 })).arrayBuffer());
    let text = "";
    for (const byte of bytes) text += String.fromCharCode(byte);
    return btoa(text);
  }, `data:image/png;base64,${png.toString("base64")}`);
  return Buffer.from(data, "base64");
}

/** Nothing waits any more, nothing moves, and nothing went wrong. */
async function settled(page: Page, name: string) {
  await page.locator("h1, main").first().waitFor();
  await page.waitForFunction(() => !document.querySelector("[aria-busy=true], [data-waits]"), undefined, { timeout: 20_000 });
  await page.evaluate(async () => { await document.fonts.ready; await Promise.all(document.getAnimations().filter((one) => one.effect?.getTiming().iterations !== Infinity).map((one) => one.finished.catch(() => {}))); });
  await page.waitForTimeout(700);
  const wrong = await page.evaluate(() => /did not load|does not answer yet|Something went wrong|This request does not exist|There is no page|Try again/.exec(document.querySelector("main")?.innerText ?? "")?.[0]);
  if (wrong) throw new Error(`${name}: the page says "${wrong}"`);
}

/** What the picture is cut to: the blocks it shows, and no more than its height. */
async function cut(page: Page, shot: Shot, phone: boolean): Promise<Box> {
  const blocks = (shot.shows?.(page) ?? [page.locator("main")]).map((one) => one.first());
  for (const one of blocks) await one.waitFor();
  // On a phone they may stand in another order.
  const tops = await Promise.all(blocks.map(async (one) => (await one.boundingBox())!.y));
  await blocks[tops.indexOf(Math.min(...tops))]!.evaluate((element, above) => { element.style.scrollMarginTop = `${above}px`; element.scrollIntoView({ block: "start" }); }, shot.around ?? 0);
  await page.waitForTimeout(300);
  const boxes = await Promise.all(blocks.map(async (one) => (await one.boundingBox())!));
  const [left, top] = [Math.min(...boxes.map(({ x }) => x)), Math.min(...boxes.map(({ y }) => y))];
  const [right, bottom] = [Math.max(...boxes.map(({ x, width }) => x + width)), Math.max(...boxes.map(({ y, height }) => y + height))];
  const tall = (phone ? shot.phone : shot.tall) ?? (phone ? 440 : 520);
  // It ends where a row or a block does, or else between two lines: never through a word or a drawing.
  const height = await page.evaluate(({ x, width, from, most }) => {
    // What a sheet lies over is not read.
    const sheet = [...document.querySelectorAll("[role=dialog]")].at(-1);
    const over = sheet?.getBoundingClientRect();
    // The table behind a chart is there for those who cannot see it, in a box of one pixel.
    const unseen = [...document.querySelectorAll("main table")].filter((table) => table.parentElement!.getBoundingClientRect().width <= 1);
    const within = [...document.querySelectorAll("main *, [role=dialog] *")].filter((one) => !unseen.some((table) => table.contains(one))).map((one) => ({ one, at: one.getBoundingClientRect() })).filter(({ one, at }) => at.right > x && at.left < x + width && at.width > 1 && !(over && !sheet!.contains(one) && at.bottom > over.top && at.top < over.bottom && at.right > over.left && at.left < over.right));
    const lines = within.filter(({ one }) => [...one.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())).map(({ at }) => at);
    const drawings = within.filter(({ one, at }) => one.matches("svg, canvas") && at.height > 40).map(({ at }) => at);
    const isClean = (end: number) => !lines.some(({ top, bottom }) => top < end && bottom > end - 1) && !drawings.some(({ top, bottom }) => top < end - 3 && bottom > end + 3);
    const last = from + most;
    const ends = within.filter(({ one }) => one.matches("[role=row], section, li, article")).map(({ at }) => at.bottom).filter((end) => end > from + most * 0.7 && end <= last + 1 && isClean(end));
    // Beside a row that ends there, another list may be in the middle of one: rather where both end.
    const rows = within.filter(({ one }) => one.matches("[role=row]")).map(({ at }) => at);
    const both = ends.filter((end) => !rows.some(({ top, bottom }) => top < end - 3 && bottom > end + 3));
    if (ends.length) return Math.max(...(both.length ? both : ends)) - from;
    for (let end = last; end > from + most * 0.7; end--) if (isClean(end) && isClean(end - 8)) return end - from;
    return most;
  }, { x: left, width: right - left, from: top, most: Math.min(tall, bottom - top) });
  const around = phone ? Math.min(shot.around ?? 0, left) : (shot.around ?? 0);
  return { x: Math.round(left - around), y: Math.round(top - around), width: Math.round(Math.min(right - left + 2 * around, phone ? PHONE : Infinity)), height: Math.round(height + 2 * around) };
}

const readIn = (page: Page, box: Box) =>
  page.evaluate(({ x, y, width, height }) => {
    const seen = [...document.querySelectorAll("main *, aside *")].filter((element) => {
      if (![...element.childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim())) return false;
      const at = element.getBoundingClientRect();
      const table = element.closest("table")?.parentElement;
      return at.width > 1 && !(table && table.getBoundingClientRect().width <= 1) && at.left >= x - 1 && at.right <= x + width + 1 && at.top >= y - 1 && at.top < y + height && element.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    });
    return [...new Set(seen)].map((element) => element.textContent.trim().replace(/\s+/g, " ")).filter(Boolean).join(" · ");
  }, box);

async function take(browser: Browser, empty: Page, still: Pick<Still, "url" | "at">, shot: Shot) {
  const sizes: { crop?: Size; phone?: Size } = {};
  let says = "";
  let address = typeof shot.page === "string" ? shot.page : "";
  const open = async (width: number, height: number, day: boolean) => {
    const context = await browser.newContext({ baseURL: still.url, viewport: { width, height }, deviceScaleFactor: 2, colorScheme: day ? "light" : "dark", timezoneId: "Europe/Paris", locale: "en-GB", reducedMotion: "reduce", ...(width === PHONE && { hasTouch: true, isMobile: true }) });
    await context.addInitScript(([key, theme]) => localStorage.setItem(key!, theme!), [KEY, day ? "light" : "dark"]);
    const page = await context.newPage();
    await page.clock.setFixedTime(still.at);
    page.setDefaultTimeout(15_000);
    if (typeof shot.page !== "string") address ||= await shot.page(page);
    await page.goto(address);
    await settled(page, shot.name);
    await shot.first?.(page);
    await settled(page, shot.name);
    return page;
  };
  const keep = async (page: Page, part: string, day: boolean, clip?: Box) => Bun.write(join(to, `${shot.name}${part}${day ? "-light" : ""}.webp`), await webp(empty, await page.screenshot({ ...(clip && { clip }), caret: "hide" })));

  if (!address) await (await open(1440, 900, false)).context().close();
  await Promise.all([false, true].map(async (day) => {
    const page = await open(1440, 900, day);
    await keep(page, "-whole", day);
    // The page itself gets the width of the picture, beside a menu that keeps its own.
    const narrow = await open(1000, shot.window ?? 1400, day);
    const menu = await narrow.evaluate(() => innerWidth - document.querySelector("main")!.getBoundingClientRect().width);
    await narrow.setViewportSize({ width: Math.round(menu + (shot.wide ?? WIDE)), height: shot.window ?? 1400 });
    await settled(narrow, shot.name);
    const small = await open(PHONE, 1200, day);
    for (const [part, one] of [["crop", narrow], ["phone", small]] as const) {
      const box = await cut(one, shot, part === "phone");
      await keep(one, part === "phone" ? "-phone" : "", day, box);
      sizes[part] ??= [box.width, box.height];
      if (part === "crop" && !day) says = await readIn(one, box);
    }
    await Promise.all([page, narrow, small].map((one) => one.context().close()));
  }));
  return { sizes, says };
}

if (!on && !asBuilt) {
  const { exitCode, stderr } = Bun.spawnSync(["bun", "run", "build"], { cwd: root });
  if (exitCode) throw new Error(`The build failed: ${stderr.toString().slice(-2000)}`);
}
// Of today, at an hour when a shop is open and somebody is at work.
const from = new Date();
from.setHours(14, 43, 0, 0);
const still = on ? { url: on, at: new Date(Number(at)), stop: async () => {} } : await stillVigie(from);
console.log(`The demo is on ${still.url}, where it is ${still.at.toString()} for ever (--on ${still.url} --at ${still.at.getTime()})`);
if (stays) await new Promise(() => {});

const browser = await chromium.launch({ channel: "chrome" });
const empty = await browser.newPage();
const failed: string[] = [];
try {
  const sizes = (await Bun.file(SIZES).json()) as Record<string, object>;
  for (const shot of wanted) {
    try {
      const { sizes: size, says } = await take(browser, empty, still, shot);
      sizes[shot.name] = size;
      console.log(`\n${shot.name}  ${size.crop!.join(" × ")}, on a phone ${size.phone!.join(" × ")}\n  ${says}`);
    } catch (error) {
      failed.push(shot.name);
      console.log(`\n${shot.name}  NOT TAKEN: ${error instanceof Error ? error.message.slice(0, 600) : String(error)}`);
    }
  }
  if (to.startsWith(root)) await Bun.write(SIZES, `${JSON.stringify(sizes, null, 2)}\n`);
} finally {
  await browser.close();
  await still.stop();
}
if (failed.length) { console.log(`\nNot taken: ${failed.join(", ")}`); process.exit(1); }
