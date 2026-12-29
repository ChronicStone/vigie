/**
 * Every place of Vigie, opened as a person opens it: with a shop's data and with none, at three widths, in light and in dark.
 * A page fails when it complains in the console, slides sideways, cuts a name or leaves a block that did not load.
 * Needs CLICKHOUSE_URL, Chrome and `bun run build`. PLACES=/logs,/jobs opens only those.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Page } from "playwright-core";
import { EVERY, SECTIONS } from "../../web/src/shell/places.ts";
import { looksOf } from "./looks.ts";
import { complaintsOf, createOwner, createProject, ENVIRONMENT, type Running, start } from "./running.ts";

setDefaultTimeout(60_000);
const only = process.env.PLACES?.split(",");
const pages = [...new Set([...EVERY.flatMap((place) => [place, ...(place.views ?? [])]), ...SECTIONS].map(({ to }) => to))].filter((to) => !only || only.includes(to));
const WIDTHS = [1440, 1100, 375];

let vigie: Running;
let page: Page;

beforeAll(async () => {
  // With a second environment, the bar has one thing more on every page.
  vigie = await start({ hours: 6, also: "STG" });
  // Where midnight has just passed: what happened an hour ago has its day before it, the longest that a time gets.
  const hour = new Date().getUTCHours();
  page = await vigie.open({ colorScheme: "dark", timezoneId: `Etc/GMT${hour > 12 ? `-${24 - hour}` : `+${hour}`}` });
  await createOwner(page, vigie.setupCode);
  await createProject(page, "Atelier");
  await page.evaluate(() => localStorage.setItem("vigie.theme", "system"));
}, 240_000);
afterAll(() => vigie?.stop());

/** Until every question has its answer. */
async function visit(to: string, project = "default") {
  complaintsOf(page);
  const go = () => page.goto(`${to}${to.includes("?") ? "&" : "?"}${new URLSearchParams({ project, env: ENVIRONMENT })}`);
  // Safari drops an address that is asked for while a row that was just pressed still opens its page.
  await go().catch((error: Error) => (/interrupted/.test(error.message) ? go() : Promise.reject(error)));
  await page.locator("main").waitFor();
  await page.waitForLoadState("networkidle");
  await page.waitForFunction(() => !document.querySelector("main [aria-busy=true]:not([inert] *)"));
}
const isWrong = (value: unknown) => (Array.isArray(value) ? value.length > 0 : Boolean(value));
/** Nothing, when all is well. */
async function wrongWith() {
  const all = { ...(await looksOf(page)), complaints: complaintsOf(page), didNotLoad: (await page.getByRole("button", { name: "Try again" }).count()) > 0, empty: !(await page.locator("main").innerText()).trim() };
  return Object.fromEntries(Object.entries(all).filter(([, value]) => isWrong(value)));
}

for (const [what, project] of [["with data", "default"], ["with nothing yet", "atelier"]])
  describe(what!, () => {
    for (const to of pages)
      test(to, async () => {
        const wrong: Record<number, unknown> = {};
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 900 });
          await visit(to, project);
          const found = await wrongWith();
          if (Object.keys(found).length) wrong[width] = found;
        }
        expect(wrong).toEqual({});
      });
  });

test("the environment is before the name of the page, and another one is a step that Back undoes", async () => {
  const is = (name: string) => page.getByRole("button", { name: `${name}, change the environment` });
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 900 });
    await visit("/logs");
    await is("Prod").click();
    expect(await page.getByRole("menuitemradio").allInnerTexts()).toEqual(["Prod", "Test"]);
    await page.getByRole("menuitemradio", { name: "Test" }).click();
    await is("Test").waitFor();
    expect(new URL(page.url()).searchParams.get("env")).toBe("STG");
    await page.goBack();
    await is("Prod").waitFor();
  }
  // Settings are of every environment.
  await visit("/settings/people");
  expect(await page.getByRole("button", { name: /change the environment/ }).count()).toBe(0);
});

test.skipIf(Boolean(only) && !only!.includes("/entities/order"))("the orders are never wider than their block: the columns that matter less leave first", async () => {
  const wrong: Record<number, unknown> = {};
  await page.setViewportSize({ width: 1440, height: 900 });
  await visit("/entities/order");
  const table = page.locator("main [role=grid]").first();
  for (const width of [1440, 1181, 1180, 901, 900, 820, 768, 700, 641, 601]) {
    await page.setViewportSize({ width, height: 900 });
    await page.waitForTimeout(200);
    const over = await table.evaluate((box) => box.scrollWidth - box.clientWidth);
    const heads = (await table.getByRole("columnheader").allInnerTexts()).map((one) => one.trim());
    if (over > 0 || !["Order", "Customer", "Total", "Failed at", "Last"].every((one) => heads.includes(one))) wrong[width] = { over, heads };
  }
  expect(wrong).toEqual({});
});

/** Letters are not steps: Back leaves the list, and the field says what the address says. */
describe("a search", () => {
  for (const [to, label] of Object.entries({ "/issues": "Find an issue", "/customers": "Find a customer", "/alerts": "Find an alert", "/alerts/incidents": "Find an alert", "/logs": "Filter lines" }))
    test(to, async () => {
      const field = page.getByLabel(label).last();
      const words = () => new URL(page.url()).searchParams.get("q");
      await page.setViewportSize({ width: 1440, height: 900 });
      await visit("/services/list");
      await visit(to);
      const steps = await page.evaluate(() => history.length);
      // Slower than what the address waits for, so that every letter is written on its own.
      await field.pressSequentially("card", { delay: 400 });
      await page.waitForURL(() => words() === "card");
      expect([await field.inputValue(), await page.evaluate(() => history.length)]).toEqual(["card", steps]);
      await page.goBack();
      await page.waitForURL("**/services/list*");
      await page.goForward();
      await page.waitForURL(() => words() === "card");
      expect(await field.inputValue()).toBe("card");
    });
});

/** The pages of one thing: a run, an issue, a customer. The lists lead to them, so the first link that a list gives is opened. */
describe("one thing", () => {
  const routes = join(import.meta.dir, "../../web/src/routes");
  // The others only lead somewhere else.
  const kinds = [...new Bun.Glob("_app.*$*.tsx").scanSync(routes)]
    .filter((file) => file !== "_app.$.tsx" && readFileSync(join(routes, file), "utf8").includes("component:"))
    .map((file) => `/${file.slice("_app.".length, -".tsx".length).replace(/\.index$/, "").replaceAll(".", "/")}`)
    .sort();
  const linkTo = (route: string) => [...known].find((one) => new RegExp(`^${route.replace(/\$\w+/g, "[^/]+")}$`).test(one));
  const known = new Set<string>();
  const collect = async (from: string) => {
    await visit(from);
    const read = async () => { for (const link of await page.locator("main a[href^='/']").evaluateAll((links) => [location.pathname, ...links.map((one) => (one as HTMLAnchorElement).pathname)])) if (!pages.includes(link)) known.add(link); };
    await read();
    // A row opens its page, or a rail that leads there.
    const row = page.locator("main [role=grid][data-press] [role=rowgroup] [role=row][id]").first();
    if (!(await row.count())) return;
    await row.click();
    await page.waitForLoadState("networkidle");
    await read();
  };
  beforeAll(async () => {
    await page.setViewportSize({ width: 1440, height: 900 });
    for (const to of [...pages, ...(only ? [] : ["/services/database?what=tables"])]) await collect(to);
    // Some are only reached from the page of another thing.
    for (const link of kinds.map(linkTo)) if (link) await collect(link);
  }, 240_000);
  for (const route of kinds)
    test(route, async () => {
      const link = linkTo(route);
      if (!link) return console.log(`${route}: no list of the demo leads there`);
      const wrong: Record<number, unknown> = {};
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await visit(link);
        const found = await wrongWith();
        if (Object.keys(found).length) wrong[width] = { link, ...found };
      }
      expect(wrong).toEqual({});
    });
});

describe("what slides", () => {
  const top = () => page.locator("main").evaluate((main) => main.scrollTop);
  const slide = (to: number) => page.locator("main").evaluate((main, at) => { main.scrollTop = at; }, to);
  const isNamed = (inBar: boolean) => page.waitForFunction((is) => ((document.querySelector("header h1") as HTMLElement).offsetWidth > 1) === is, inBar);
  beforeEach(async () => {
    // Low enough for ten providers to be longer than the screen.
    await page.setViewportSize({ width: 375, height: 420 });
    await visit("/services/providers");
  });
  const open = async () => {
    await page.locator("main [role=grid] [role=rowgroup] [role=row]").last().click();
    await page.waitForURL("**/services/providers/*");
    await page.locator("main [data-piece=object] h2").waitFor();
    await page.waitForFunction(() => !document.querySelector("main [aria-busy=true]:not([inert] *)"));
    // The router puts it at its top once all of it is drawn. Nobody slides a page that has been there for a hundredth of a second.
    await page.waitForTimeout(300);
  };
  /** Each place it was at, and how high it was then: what moved it is found from these. */
  const listen = () => page.locator("main").evaluate((main) => { const all: string[] = (window as any).slid = []; main.addEventListener("scroll", () => all.push(`${Math.round(performance.now())} ms: ${main.scrollTop} of ${main.scrollHeight}, ${location.search}`)); });
  test("another page opens at its top, Back finds the list where it was left, a step in a page moves nothing", async () => {
    // Pressing a row brings it into sight first.
    await page.locator("main [role=grid] [role=rowgroup] [role=row]").last().scrollIntoViewIfNeeded();
    const left = await top();
    expect(left).toBeGreaterThan(100);
    await open();
    expect(await top()).toBe(0);
    await slide(200);
    await page.goBack();
    await page.waitForURL("**/services/providers?*");
    await page.waitForFunction((at) => document.querySelector("main")!.scrollTop === at, left);
    await open();
    await listen();
    await slide(150);
    await page.getByRole("button", { name: /^Period, / }).click();
    await page.getByRole("menuitem", { name: "Last 7 days" }).click();
    await page.waitForURL("**range=7d*");
    // The answers of the period before stay until the new ones are there, and the page may get shorter with them.
    await page.waitForFunction(() => !document.querySelector("main [aria-busy=true]:not([inert] *)"));
    await page.waitForTimeout(500);
    // When a line above gets longer, the browser slides by as much, so that what is read stays under the eyes.
    const { most, now } = await page.locator("main").evaluate((main) => ({ most: main.scrollHeight - main.clientHeight, now: main.scrollTop }));
    const isThere = Math.abs(now - Math.min(150, most)) < 40;
    if (!isThere) console.log(page.url(), now, most, await page.evaluate(() => (window as any).slid));
    expect([isThere, most > 40]).toEqual([true, true]);
  });
  test("a name slid out of sight comes back in the bar of a phone", async () => {
    await open();
    await isNamed(false);
    await slide(400);
    await isNamed(true);
    await slide(0);
    await isNamed(false);
  });
});

/** The longest words the bar has to say, "25 Dec 19:02 to 26 Dec 19:02", take room from the others. */
describe("a period across a midnight", () => {
  for (const to of pages)
    test(to, async () => {
      const wrong: Record<number, unknown> = {};
      for (const width of [1440, 1280, 375]) {
        await page.setViewportSize({ width, height: 900 });
        await page.goto(`${to}?${new URLSearchParams({ project: "default", env: ENVIRONMENT, from: String(Date.now() - 86_400_000), to: String(Date.now()) })}`);
        await page.locator("main").waitFor();
        await page.waitForLoadState("networkidle");
        const bar = await page.locator("header").first().evaluate((row) => ({
          over: Math.max(0, row.scrollWidth - row.clientWidth),
          // On a phone some buttons are their icon alone.
          cut: innerWidth < 600 ? [] : [...row.querySelectorAll<HTMLElement>("button")].filter((one) => one.checkVisibility() && one.scrollWidth > one.clientWidth + 1).map((one) => one.innerText),
        }));
        if (bar.over || bar.cut.length) wrong[width] = bar;
      }
      expect(wrong).toEqual({});
    });
});

describe("in light and in dark", () => {
  const paint = async (theme: "light" | "dark") => {
    // What still waits below the window moves for ever: nothing moves for who asked for less of it.
    await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" });
    await page.waitForFunction((wanted) => document.documentElement.dataset.theme === wanted && document.getAnimations().every(({ playState }) => playState !== "running"), theme);
  };
  /** How light the page is, from 0 to 1, and how far its text is from it (4.5 is what WCAG asks). */
  const shades = () =>
    page.evaluate(() => {
      const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
      const lightOf = (colour: string) => {
        canvas.clearRect(0, 0, 1, 1);
        canvas.fillStyle = colour;
        canvas.fillRect(0, 0, 1, 1);
        const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data;
        const [red, green, blue] = [r!, g!, b!].map((one) => one / 255).map((one) => (one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4));
        return a === 0 ? null : 0.2126 * red! + 0.7152 * green! + 0.0722 * blue!;
      };
      let under: Element | null = document.querySelector("main");
      while (under && lightOf(getComputedStyle(under).backgroundColor) === null) under = under.parentElement;
      const page = lightOf(getComputedStyle(under!).backgroundColor)!;
      const text = lightOf(getComputedStyle(document.querySelector("main")!).color)!;
      return { page, contrast: (Math.max(page, text) + 0.05) / (Math.min(page, text) + 0.05) };
    });

  for (const to of pages)
    test(to, async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await visit(to);
      await paint("light");
      const light = { ...(await shades()), wrong: await wrongWith() };
      await paint("dark");
      const dark = await shades();
      expect(light.wrong).toEqual({});
      expect(light.page).toBeGreaterThan(0.6);
      expect(dark.page).toBeLessThan(0.1);
      expect(Math.min(light.contrast, dark.contrast)).toBeGreaterThan(4.5);
    });
});

describe("with the keyboard alone", () => {
  for (const to of pages)
    test(to, async () => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await visit(to);
      // Those whose rows open something.
      const lists = page.locator("main [role=grid][data-press]");
      if (!(await lists.count())) return;
      // The first thing Tab reaches is the way past the menu.
      await page.keyboard.press("Tab");
      await page.keyboard.press("Enter");
      const isOnList = () => page.evaluate(() => document.activeElement?.matches("[role=grid][data-press]"));
      let presses = 0;
      while (!(await isOnList()) && presses++ < 30) await page.keyboard.press("Tab");
      expect(await isOnList()).toBe(true);
      // The demo goes on: rows that are read again as the key goes down have nobody to take it, and a person presses again.
      const isOnRow = () => page.evaluate(() => Boolean(document.activeElement?.getAttribute("aria-activedescendant")));
      for (let downs = 0; !(await isOnRow()) && downs < 5; downs++) {
        await page.keyboard.press("ArrowDown");
        await page.waitForTimeout(200 * (downs + 1));
      }
      expect(await isOnRow()).toBe(true);
    });
});
