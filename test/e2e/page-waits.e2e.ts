/**
 * The wait of a page is a drawing of that page: while its answers are held, each piece of the kit it will have stands already where it will be, and no other.
 * Each page is opened once, so that Vigie knows how many rows there were, then again with every answer of its own held. What a page has off today is counted in page-waits.json, and only goes down.
 * The demo goes on while this looks at it: an alert ends, a run stops. A page that came with other blocks than it had two seconds before is opened again: no wait can know what had not happened. HOURS=<n> fills the store with so many hours.
 * Needs CLICKHOUSE_URL, Chrome and `bun run build`. PLACES=/jobs,/logs looks at those alone, SHOTS=<folder> keeps each wait beside its page, WAITS=write writes the counts, WAITS=say says what is off.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page, Route } from "playwright-core";
import { everywhere, inPrd, isOfOne, ROUTES, settled } from "./everywhere.ts";
import { createOwner, type Running, start } from "./running.ts";

setDefaultTimeout(90_000);
const only = process.env.PLACES?.split(",");
const [shots, writes] = [process.env.SHOTS, process.env.WAITS === "write"];
const kept = join(import.meta.dir, "page-waits.json");
const most = JSON.parse(readFileSync(kept, "utf8")) as Record<string, number>;
const WIDTHS = [1440, 375];
const HIGH = 900;
/** Pages that wait right down to their end: what is wrong under the window comes into it the day a block over it is lower. */
const WHOLE: Record<string, number> = { "/services/releases/$version": 2600 };
/** How far a piece may be from where it waited. */
const NEAR = 8;
/** On a phone a sentence of the demo may take one line more than its letters say: 20 px, and all that is under it. No wait can know where words break. */
const LINE = 20;
/** So may the cause at a step of a flow, on any screen: its steps are side by side, in columns of 200 px. And what stopped a step of a trace, in its panel of 400 px. */
const NARROW = new Set(["/flows/$id", "/traces/$id"]);
/** The small text of a panel has lines of 17 px, and the space around it takes 2 of them back. */
const isOneLine = (off: number) => off >= 15 && off <= LINE + 1;

let vigie: Running;
let page: Page;
let found: Map<string, string>;
/** What the frame of every page asks. It is not held: without it there is no page to look at. */
const ofShell = new Set<string>();
let held: Route[] | null = null;
const nameOf = (url: string) => new URL(url).pathname;

beforeAll(async () => {
  vigie = await start({ hours: Number(process.env.HOURS ?? 6) });
  page = await vigie.open({ colorScheme: "dark" });
  await createOwner(page, vigie.setupCode);
  if (shots) mkdirSync(shots, { recursive: true });
  found = await everywhere(vigie, page, only?.every((place) => !isOfOne(place)));
  const asks = async (address: string) => {
    const all = new Set<string>();
    const hear = (request: { url: () => string }) => { if (request.url().includes("/_serverFn/")) all.add(nameOf(request.url())); };
    page.on("request", hear);
    await page.goto(inPrd(vigie, address));
    await settled(page);
    page.off("request", hear);
    return all;
  };
  const [one, other] = [await asks("/settings/account"), await asks("/explore/sql")];
  for (const name of one) if (other.has(name)) ofShell.add(name);
  await page.route(/\/_serverFn\//, (route) => { if (held && !ofShell.has(nameOf(route.request().url()))) held.push(route); else void route.continue().catch(() => {}); });
}, 600_000);
afterAll(async () => {
  await vigie?.stop();
  if (writes) writeFileSync(kept, `${JSON.stringify(Object.fromEntries(Object.entries({ ...(only && most), ...now }).filter(([, off]) => off > 0).toSorted(([a], [b]) => a.localeCompare(b))), null, 1)}\n`);
});

/** Every row of the menu, and where it stands. */
const rowsOfMenu = () => page.evaluate(() => [...document.querySelectorAll<HTMLElement>('aside nav li')].filter((one) => one.checkVisibility({ visibilityProperty: true })).map((one) => { const { left, top, height } = one.getBoundingClientRect(); return `${one.querySelector("a")?.title ?? ""} ${[left, top, height].map(Math.round)}`; }));
test("the menu of the app stands where it stood, before the server has said anything but who may come in", async () => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/settings/account");
  await page.locator("nav[aria-label=Settings] a").first().waitFor();
  await settled(page);
  const there = await rowsOfMenu();
  expect(there.length).toBeGreaterThan(10);
  // The first thing asked is who this is: without it there is no page. All the rest is held.
  let first = "";
  const waits: Route[] = [];
  const hold = (route: Route) => { const name = nameOf(route.request().url()); first ||= name; if (name === first) void route.fallback(); else waits.push(route); };
  await page.route(/\/_serverFn\//, hold);
  await page.reload({ waitUntil: "commit" });
  await page.locator("nav[aria-label=Settings]").waitFor({ state: "attached" });
  await page.waitForTimeout(500);
  const stood = await rowsOfMenu();
  await page.unroute(/\/_serverFn\//, hold);
  for (const route of waits) void route.continue().catch(() => {});
  expect(waits.length).toBeGreaterThan(0);
  expect(stood).toEqual(there);
});

type Piece = { piece: string; name: string; at: [number, number, number, number] };
/** What stands in the window, from the top. Not what scrolled away, nor what is in a row: no wait can know it. */
const piecesOf = () => page.evaluate(() => {
  const scrolls = new Set([...document.querySelectorAll<HTMLElement>("main *")].filter((one) => one.scrollHeight > one.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(one).overflowY)));
  const inSight = (element: Element) => { for (let up = element.parentElement; up; up = up.parentElement) if (scrolls.has(up) && element.getBoundingClientRect().top >= up.getBoundingClientRect().bottom - 1) return false; return true; };
  return [...document.querySelectorAll<HTMLElement>("main [data-piece]")].filter((one) => !one.parentElement!.closest("[role=grid], [role=table]")).flatMap((one): Piece[] => {
    const { left, top, width, height, bottom } = one.getBoundingClientRect();
    if (width < 2 || height < 2 || top >= innerHeight || bottom <= 0 || left >= innerWidth || left + width <= 0 || !one.checkVisibility() || !inSight(one)) return [];
    // Where it ends below the window nobody sees it.
    return [{ piece: one.dataset.piece!, name: one.getAttribute("aria-label") ?? one.querySelector("h1, h2")?.textContent ?? "", at: [left, top, width, Math.min(bottom, innerHeight) - top].map(Math.round) as Piece["at"] }];
  });
  type Piece = { piece: string; name: string; at: [number, number, number, number] };
});
const said = ({ piece, name, at: [x, y, w, h] }: Piece) => `${piece}${name && ` "${name.slice(0, 40)}"`} at ${x},${y}, ${w} by ${h}`;

/** Each piece of the page takes the nearest piece of the wait that is of its kind, the closest two first. What is left on one side or on the other is off. */
function offBetween(waits: Piece[], there: Piece[], high: number, isPhone = false): string[] {
  const pairs = there.flatMap((one) => waits.filter(({ piece }) => piece === one.piece).map((wait) => ({ one, wait, far: Math.max(...one.at.map((value, i) => Math.abs(value - wait.at[i]!))) }))).toSorted((a, b) => a.far - b.far);
  const [came, stood] = [new Map<Piece, { wait: Piece; far: number }>(), new Set<Piece>()];
  for (const { one, wait, far } of pairs) if (!came.has(one) && !stood.has(wait)) { came.set(one, { wait, far }); stood.add(wait); }
  // The other side of it is just under the window: as near as any that is within reach.
  const isEdge = ({ at: [, top] }: Piece) => top >= high - (isPhone ? LINE : NEAR);
  return [
    ...there.flatMap((one) => { const near = came.get(one); return !near ? isEdge(one) ? [] : [`${said(one)}: nothing waited there`] : near.far > NEAR && !(isPhone && isOneLine(near.far)) ? [`${said(one)}: waited at ${near.wait.at.slice(0, 2).join(",")}, ${near.wait.at[2]} by ${near.wait.at[3]}`] : []; }),
    ...waits.filter((one) => !stood.has(one) && !isEdge(one)).map((one) => `${said(one)}: waited, and never came`),
  ];
}

/** The wait once it stands still: a busy machine takes seconds to draw it, and an empty page is no wait. */
async function waiting() {
  let [last, still] = ["", 0];
  for (let tries = 0; tries < 40; tries++) {
    await page.waitForTimeout(250);
    const pieces = await piecesOf();
    const drawn = `${held!.length} ${JSON.stringify(pieces)}`;
    still = drawn === last ? still + 1 : 0;
    last = drawn;
    if (still >= (held!.length && pieces.length ? 2 : 8)) return pieces;
  }
  return piecesOf();
}

/** So many times a page may have moved by itself before that is what is wrong. */
const TRIES = 4;
const now: Record<string, number> = {};
for (const { address } of ROUTES.filter((route) => !only || only.includes(route.address)))
  test(address, async () => {
    const to = found.get(address);
    if (!to) return console.log(`not reached: ${address}`);
    const off: string[] = [];
    const high = WHOLE[address] ?? HIGH;
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: high });
      const name = join(shots ?? "", `${address.slice(1).replaceAll("/", "_") || "home"}-${width}`);
      for (let tries = 1; ; tries++) {
        await page.goto(inPrd(vigie, to));
        await settled(page);
        const before = await piecesOf();
        held = [];
        await page.reload();
        await page.locator("main").waitFor();
        const waits = await waiting();
        const asks = held.length;
        if (shots && asks) await page.screenshot({ path: `${name}-waits.png` });
        const go = held;
        held = null;
        for (const route of go) void route.continue().catch(() => {});
        await settled(page);
        if (shots && asks) await page.screenshot({ path: `${name}.png` });
        // A page that asks nothing waits for nothing.
        if (!asks) break;
        const there = await piecesOf();
        const moved = offBetween(before, there, high);
        if (moved.length && tries < TRIES) { console.log(`${address} at ${width} moved by itself: ${moved[0]}`); continue; }
        off.push(...offBetween(waits, there, high, width < 600 || NARROW.has(address)).map((line) => `${width}: ${line}`));
        break;
      }
    }
    now[address] = off.length;
    if (writes || process.env.WAITS === "say") return console.log([address, ...off].join("\n   "));
    if (off.length > (most[address] ?? 0)) expect(off).toEqual([]);
  });

test("what somebody typed and opened while a page waited is there when its answer comes", async () => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(inPrd(vigie, "/settings/people"));
  await settled(page);
  held = [];
  await page.reload();
  // It is in the bar, over the page. By its label: behind a dialog it has no role any more.
  const find = page.getByLabel("Find a person");
  await find.fill("ada");
  await page.getByRole("button", { name: "Add a team" }).click();
  await page.getByRole("dialog").getByRole("textbox").first().fill("Night shift");
  const go = held;
  held = null;
  expect(go.length).toBeGreaterThan(0);
  for (const route of go) void route.continue().catch(() => {});
  await settled(page);
  expect(await page.getByRole("dialog").getByRole("textbox").first().inputValue()).toBe("Night shift");
  expect(await find.inputValue()).toBe("ada");
});
