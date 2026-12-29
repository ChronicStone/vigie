/**
 * The site reads code as the app does: every word of code on the first page, and in each block of the docs, in the theme locked for its kind (DESIGN.md, Reading), in dark and in light.
 * What each text is, reading.ts recognises by itself, as it does for the app. It reads the site as it was built: `bun run generate` in site/ comes first.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { type Browser, chromium, type Page } from "playwright-core";
import { readingOf, TOKENS } from "./reading.ts";

setDefaultTimeout(300_000);
const BUILT = `${import.meta.dir}/../../site/.output/public`;
const THEMES = ["dark", "light"] as const;

let server: ReturnType<typeof Bun.serve>;
let browser: Browser;
beforeAll(async () => {
  if (!existsSync(`${BUILT}/index.html`)) throw new Error("The site is not built: run `bun run generate` in site/.");
  server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
    const path = decodeURIComponent(new URL(request.url).pathname);
    for (const file of [`${BUILT}${path}`, `${BUILT}${path}/index.html`].map((at) => Bun.file(at))) if (!path.endsWith("/") && (await file.exists())) return new Response(file);
    return path === "/" ? new Response(Bun.file(`${BUILT}/index.html`)) : new Response(null, { status: 404 });
  } });
  browser = await chromium.launch({ channel: "chrome" });
});
afterAll(async () => { await browser?.close(); await server?.stop(true); });

/** Names of products that end as a file does. The app has none of them in its words. */
const PRODUCT = /^PLAIN file "(?:Next|Node)\.js" /;
const read = async (page: Page) => (await readingOf(page, TOKENS)).filter((line) => !PRODUCT.test(line));

/** The inks that have no colour here: a word would wear that of the words around it, and nobody would know. */
const missing = (page: Page) => page.evaluate((tokens) => tokens.filter((name) => !getComputedStyle(document.documentElement).getPropertyValue(`--${name}`)), [...TOKENS, "k-bad-ink"]);

async function open(theme: (typeof THEMES)[number]): Promise<Page> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: theme, reducedMotion: "reduce" });
  await context.addInitScript((mode) => localStorage.setItem("nuxt-color-mode", mode), theme);
  return context.newPage();
}

/** What changes the words on the first page. The light and the line through the requests change no word of code. */
const PRESSES = ["#tell [data-step]", "#slow [data-share]", "#trace [data-pick]", "#agents [data-answer]", "#sees nav button, #sees .names button", "#asked summary"];

/** It is always night there, with two days in it: the theme of the reader changes nothing. */
test("the first page, as it opens and after each press", async () => {
  const page = await open("light");
  await page.goto(server.url.href);
  const off = new Set(await read(page));
  expect(await page.locator("[data-ink]").count()).toBeGreaterThan(150);
  expect(await missing(page)).toEqual([]);
  for (const press of PRESSES) {
    const many = await page.locator(press).count();
    expect(many, press).toBeGreaterThan(0);
    for (let i = 0; i < many; i++) {
      // What an answer hides is not there to be pressed: "Allow" is hidden until the example resets.
      if (press.includes("data-answer") && i) await page.getByRole("button", { name: "Reset example" }).click();
      await page.locator(press).nth(i).click();
      for (const line of await read(page)) if (!off.has(line)) off.add(`${line}, after ${press} ${i + 1}`);
    }
  }
  expect([...off]).toEqual([]);
  await page.context().close();
});

test("the first page fits every width, and says nothing in the console", async () => {
  const context = await browser.newContext({ reducedMotion: "reduce" }), page = await context.newPage();
  const said: string[] = [];
  page.on("console", (message) => { if (["error", "warning"].includes(message.type())) said.push(message.text()); });
  page.on("pageerror", (error) => said.push(error.message));
  page.on("response", (answer) => { if (answer.status() >= 400) said.push(`${answer.status()} ${answer.url()}`); });
  for (const width of [1920, 1440, 1180, 960, 768, 375, 320]) {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(server.url.href);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width} px`).toBeLessThanOrEqual(width);
  }
  expect(said).toEqual([]);
  await context.close();
});

test("its script holds no grammar: the words come read", async () => {
  const [script] = await Array.fromAsync(new Bun.Glob("landing/*.js").scan(BUILT));
  expect((await Bun.file(`${BUILT}/${script}`).text()).includes("tokenizeTimeLimit")).toBe(false);
});

test.each([...THEMES])("every block of code in the docs, %s", async (theme) => {
  const page = await open(theme);
  // The page as it was written: the blocks are in it, and the scripts have nothing to add to them.
  await page.route("**/*.js", (route) => route.abort());
  const paths = (await Array.fromAsync(new Bun.Glob("docs/**/*.html").scan(BUILT))).toSorted();
  const off: string[] = [];
  let blocks = 0;
  for (const path of paths) {
    await page.goto(`${server.url.href}${path}`);
    // Alone, and those behind a tab too: the words around them are for people.
    blocks += await page.evaluate(() => {
      const all = [...document.querySelectorAll<HTMLElement>(".block")];
      for (const block of all) block.style.display = "";
      document.body.replaceChildren(...all);
      return all.length;
    });
    for (const line of await read(page)) off.push(`${path}: ${line}`);
  }
  expect(blocks).toBeGreaterThan(150);
  expect(await missing(page)).toEqual([]);
  expect(off).toEqual([]);
  await page.context().close();
});
