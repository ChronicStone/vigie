/** Every page there is, with one address for each: found as a person finds them, from the places, through the links and the first row of each list. */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { EVERY, SECTIONS } from "../../web/src/shell/places.ts";
import { ENVIRONMENT, type Running } from "./running.ts";

/** `_app.jobs.kinds.$kind.tsx`: its address, and what matches it. `[server]` is written so since the build keeps `*.server.*` out of the page. The ones without a step to fill come first, so that `new` is never an id. */
export const ROUTES = readdirSync(join(import.meta.dir, "../../web/src/routes")).filter((file) => file.startsWith("_app.") && !file.includes("$.tsx")).map((file) => {
  const address = `/${file.slice(5, -4).replace(/\.?index$/, "").replaceAll(/[.[\]]+/g, "/").replace(/\/$/, "")}`;
  return { address, matches: new RegExp(`^${address.replaceAll(/\$\w+/g, "[^/]+").replaceAll(".", "\\.")}$`) };
}).toSorted((a, b) => a.address.split("$").length - b.address.split("$").length);
/** It shows one thing, which its address must name: after a "$", or in what follows a "?" where the name has a slash of its own. */
export const isOfOne = (address: string) => address.includes("$") || address.endsWith("/one");
const routeOf = (path: string) => ROUTES.find(({ matches }) => matches.test(path))?.address;

export const inPrd = (vigie: Running, address: string, environment = ENVIRONMENT) => {
  const url = new URL(address, vigie.base);
  url.searchParams.set("env", environment);
  return url.pathname + url.search;
};
export async function settled(page: Page) {
  await page.locator("main").waitFor();
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.waitForFunction(() => !document.querySelector("main [aria-busy=true]:not([inert] *)"), undefined, { timeout: 15_000 }).catch(() => {});
  // What arrives has arrived.
  await page.waitForTimeout(400);
}

/** So many tabs look for them at once. */
const TABS = 4;
/** One address for each route, with what it needs. `only`: the places as they are, nothing is looked for. */
export async function everywhere(vigie: Running, page: Page, only = false, environment = ENVIRONMENT): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const learn = (address: string) => {
    const { pathname, search } = new URL(address, vigie.base);
    const route = routeOf(pathname);
    if (route && !found.has(route)) found.set(route, pathname + search);
  };
  for (const { to } of [...EVERY.flatMap((place) => [place, ...(place.views ?? [])]), ...SECTIONS]) learn(to);
  // What names nothing is opened as it is.
  for (const { address } of ROUTES) if (!isOfOne(address) && address !== "/settings") learn(address || "/");
  if (only) return found;
  found.set("tables", "/services/database?what=tables");
  const tabs = [page, ...(await Promise.all(Array.from({ length: TABS - 1 }, () => page.context().newPage())))];
  const seen = new Set<string>();
  // All that is known is opened, then all that it showed. What each page showed is learned in the order of the pages, whichever came first.
  for (let round: string[]; (round = [...found.keys()].filter((route) => !seen.has(route))).length; ) {
    const shown: string[][] = [];
    const left = round.map((route, nth) => ({ route, nth }));
    await Promise.all(tabs.map(async (tab) => {
      for (let next = left.shift(); next; next = left.shift()) shown[next.nth] = await linksOf(tab, next.route, inPrd(vigie, found.get(next.route)!, environment));
    }));
    for (const route of round) seen.add(route);
    for (const address of shown.flat()) learn(address);
  }
  await Promise.all(tabs.slice(1).map((tab) => tab.close()));
  return found;
}

/** Where a page leads: its links, then those of the first line of each list, which opens its page or shows it beside. */
async function linksOf(page: Page, route: string, address: string): Promise<string[]> {
  const links = () => page.locator("main a[href^='/']").evaluateAll((all) => all.map((link) => (link as HTMLAnchorElement).href));
  await page.goto(address);
  await settled(page);
  const all = await links();
  const grids = page.locator("main [role=grid]");
  for (let i = 0; i < Math.min(3, await grids.count()); i++) {
    const row = grids.nth(i).locator("[role=row][data-row], [role=row]:has([role=gridcell])").first();
    if (!(await row.count())) continue;
    await row.click({ timeout: 3000, position: { x: 160, y: 12 } }).catch(() => {});
    await page.waitForTimeout(500);
    all.push(page.url(), ...(await links()));
    if (routeOf(new URL(page.url()).pathname) !== route) break;
  }
  return all;
}
