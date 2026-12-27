/**
 * How a page moves when somebody goes to it: a click on its link, on the built app, with a processor four times slower. Every place, tab and section, then one thing of each list.
 * Kept here: something new is drawn within 100 ms of the click, nothing is pushed, and nothing that was drawn goes and comes back.
 * The first tour is of somebody who was never here. The second is of the same person the next day: what a browser cannot know it remembers, so nothing moves any more.
 * Needs CLICKHOUSE_URL, Chrome and `bun run build`. MOVES=<file> writes the table, worst first, and fails nothing. PLACES=/logs,/jobs goes to those alone.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { EVERY, SECTIONS } from "../../web/src/shell/places.ts";
import { inPrd, isOfOne, ROUTES, settled } from "./everywhere.ts";
import { createOwner, type Running, start } from "./running.ts";

setDefaultTimeout(600_000);
const only = process.env.PLACES?.split(",");
const report = process.env.MOVES;
const SLOWER = 4;
/** So many go around at once. The table is measured by one alone. */
const TABS = report ? 1 : 3;
/** What somebody feels as at once. */
const AT_ONCE = 100;
/** Under it, one figure got one digit more since the last visit. A line of text that slides is five times that. */
const STILL = 0.001;

type Shift = { value: number; at: number; of: string };
/** In ms after the click. `known`: its answers are here, and what they brought has stopped moving. */
type Move = { from: string; to: string; again: boolean; /** What was pushed the very first time, when nothing was known of the page. */ never: Shift[]; first: number; drawn: number; known: number; shifts: Shift[]; long: number[]; blinks: string[] };

let vigie: Running;
let pages: Page[];
beforeAll(async () => {
  vigie = await start({ hours: 6 });
  const first = await vigie.open({ colorScheme: "dark" });
  await createOwner(first, vigie.setupCode);
  const storageState = await first.context().storageState();
  await first.context().close();
  // Each has a browser's memory of its own, as another person.
  pages = await Promise.all(Array.from({ length: TABS }, async () => {
    const page = await vigie.open({ colorScheme: "dark", storageState });
    await page.addInitScript(watcher);
    await page.goto(inPrd(vigie, "/"));
    await settled(page);
    return page;
  }));
  const took = (await Promise.all(pages.map(workOf))).toSorted((a, b) => a - b)[Math.floor(TABS / 2)]!;
  rate = Math.min(SLOWER, Math.max(1, (SLOWER * WORK) / took));
  console.log(`This computer takes ${took.toFixed(1)} ms for the work of ${WORK}: ${rate.toFixed(1)} times slower.`);
}, 240_000);
afterAll(() => vigie?.stop());

/** Runs in the page. From the click on, it writes down each image: what was new in it, what was pushed, and which words stood on it. */
function watcher() {
  const nameOf = (node: Node | null) => {
    const element = node instanceof Element ? node : node?.parentElement;
    if (!element) return "";
    const piece = element.closest("[data-piece]");
    return `${element.localName}${element.classList[0] ? `.${element.classList[0]}` : ""}${piece ? ` in ${piece.getAttribute("data-piece")} ${piece.getAttribute("aria-label") ?? piece.querySelector("h1, h2, h3")?.textContent ?? ""}` : ""} "${(element.textContent ?? "").trim().slice(0, 40)}"`;
  };
  /** Whether there is anything on the page at all, beside the menu of Settings: a word, or the ghost of what comes. */
  const isSaid = (main: Element | null) => [...(main?.querySelectorAll("*") ?? [])].some((element) => !element.closest("nav[aria-label=Settings]") && (element.matches("[data-hole], [data-wire], [role=status] *, svg, input") || [...element.childNodes].some((node) => node.nodeType === 3 && node.textContent!.trim())) && element.checkVisibility({ opacityProperty: true, visibilityProperty: true }));
  /** In ms: what is still a place without its content is waited for, as long as a slow machine may need. One that is never filled holds nobody up. */
  const PATIENT = 5_000;
  const shifts: { value: number; at: number; of: string }[] = [];
  /** What Vigie says of itself above every page may come at any moment, and then pushes it. */
  const said = () => [...document.querySelectorAll("main")].flatMap((main) => { const above = main.previousElementSibling; return above?.getAttribute("role") === "status" ? [`, under "${above.textContent}"`] : []; }).join("");
  new PerformanceObserver((list) => { for (const entry of list.getEntries() as (PerformanceEntry & { value: number; sources: { node: Node | null; previousRect: DOMRect; currentRect: DOMRect }[] })[]) shifts.push({ value: entry.value, at: entry.startTime, of: entry.sources.map(({ node, previousRect: a, currentRect: b }) => `${nameOf(node)} ${Math.round(b.x - a.x)},${Math.round(b.y - a.y)} px${Math.abs(b.width - a.width) + Math.abs(b.height - a.height) > 1 ? `, ${Math.round(a.width)} by ${Math.round(a.height)} to ${Math.round(b.width)} by ${Math.round(b.height)}` : ""}`).toSorted((a, b) => Number(a.endsWith(" 0,0 px")) - Number(b.endsWith(" 0,0 px"))).slice(0, 3).join("; ") + said() }); }).observe({ type: "layout-shift", buffered: true });

  type Seen = { first: number; drawn: number; known: number; long: number[]; blinks: string[]; done: boolean; /** The link that was pressed. */ on: string };
  const win = window as unknown as { watchMove: (to: string, words: boolean) => void; moveSeen: () => Seen & { shifts: typeof shifts } };
  let state: { at: number; seen: Seen } | undefined;
  win.watchMove = (to, words) => {
    const old = new Set(document.querySelectorAll("main [data-piece]"));
    const left = location.pathname;
    let isNew = false;
    const seen: Seen = { first: 0, drawn: 0, known: 0, long: [], blinks: [], done: false, on: "" };
    const mine: { at: number; seen: Seen } = (state = { at: 0, seen });
    const changes = new MutationObserver(() => { isNew = true; });
    addEventListener("click", (event) => { mine.at = event.timeStamp; const link = (event.target as Element).closest("a"); seen.on = link ? new URL(link.href).pathname : ""; changes.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }); }, { once: true, capture: true });
    /** A word: when it was last there, and whether it went. */
    const stood = new Map<string, "there" | number>();
    let before = 0;
    let quiet = 0;
    let bare = 0;
    let what = "";
    const image = (now: number) => {
      if (state !== mine || seen.done) return;
      requestAnimationFrame(image);
      if (!mine.at) return void (before = now);
      if (before && now - before > 50) seen.long.push(Math.round(now - before));
      before = now;
      if (isNew && !seen.first) { seen.first = -1; const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { seen.first = performance.now() - mine.at; }; port2.postMessage(0); }
      const main = document.querySelector("main");
      const pieces = [...(main?.querySelectorAll("[data-piece]") ?? [])];
      const isThere = (location.pathname === to || location.pathname !== left) && pieces.some((piece) => !old.has(piece));
      if (isThere && !seen.drawn) seen.drawn = performance.now() - mine.at;
      if (!isThere && !seen.drawn && !isSaid(main)) { bare++; what ||= `${Math.round(performance.now() - mine.at)} ms: ${(main?.innerHTML ?? "no main").slice(0, 160)}`; }
      if (words) {
        const now = new Set<string>();
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const element = node.parentElement!;
          // A line of code is one thing: its grammar cuts it in other words than what was read before it came.
          const text = (element.closest("pre code > span") ?? node).textContent!.trim().toLowerCase();
          if (!text || element.closest("script, style, title, desc") || !element.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
          // The words of the page that is left may stand on the next one too.
          const isIn = element.closest("main") !== null;
          if (isIn && !seen.drawn) continue;
          now.add(`${isIn ? "" : "frame: "}${text.slice(0, 60)}`);
        }
        for (const [word, was] of stood) if (was === "there" && !now.has(word)) stood.set(word, Math.round(performance.now() - mine.at));
        for (const word of now) { const gone = stood.get(word); if (typeof gone === "number") seen.blinks.push(`${word} (${gone} to ${Math.round(performance.now() - mine.at)} ms)`); stood.set(word, "there"); }
      }
      const isBusy = !seen.drawn || document.querySelector("main [aria-busy=true]:not([inert] *), main [data-arrives]") !== null || (performance.now() - mine.at < PATIENT && document.querySelector("main [data-wait]:not([inert] *)") !== null);
      if (isBusy) { quiet = 0; seen.known = 0; } else { if (!quiet) { quiet = performance.now(); seen.known = quiet - mine.at; } if (performance.now() - quiet > 350) { if (bare) seen.blinks.unshift(`the whole page, ${bare} images, from ${what}`); seen.done = true; changes.disconnect(); } }
    };
    requestAnimationFrame(image);
  };
  win.moveSeen = () => ({ ...state!.seen, shifts: shifts.filter(({ at }) => state!.at && at >= state!.at).map(({ value, at, of }) => ({ value, at: Math.round(at - state!.at), of })) });
}

/** In ms: what this work takes on the computer that SLOWER is said of, with all tabs at it. */
const WORK = 10;
/** The work of a page in small: boxes made, measured and thrown away. The middle one of nine. */
const workOf = (page: Page) => page.evaluate(() => {
  const took = Array.from({ length: 9 }, () => {
    const start = performance.now();
    const all = document.body.appendChild(document.createElement("div"));
    for (let i = 0; i < 3_000; i++) { const one = all.appendChild(document.createElement("p")); one.textContent = `order ${i}`; one.style.width = `${i % 300}px`; }
    all.getBoundingClientRect();
    all.remove();
    return performance.now() - start;
  });
  return took.toSorted((a, b) => a - b)[4]!;
});
/** Four times slower than that computer, whichever this one is: a server of GitHub is half as fast by itself. */
let rate = SLOWER;
const slow = async (page: Page) => (await page.context().newCDPSession(page)).send("Emulation.setCPUThrottlingRate", { rate });
const pathOf = (page: Page) => new URL(page.url()).pathname;
/** A link to it that can be seen: of the frame first, then of the page. */
const linkTo = async (page: Page, to: string) => {
  const all = page.locator("a[href]:visible");
  const at = await all.evaluateAll((links, to) => { const of = links.map((link, i) => ({ i, isIn: link.closest("main") !== null, path: new URL((link as HTMLAnchorElement).href).pathname })).filter(({ path }) => path === to); return (of.find(({ isIn }) => !isIn) ?? of[0])?.i; }, to);
  return at === undefined ? null : all.nth(at);
};

type Went = Omit<Move, "again" | "never">;
async function go(page: Page, to: string, words: boolean, turns = 3): Promise<Went | null> {
  const from = pathOf(page);
  // A list may draw its lines anew while a link of it is looked for.
  let box: { x: number; y: number; width: number; height: number } | null = null;
  for (let turn = 0; turn < 4 && !box; turn++) {
    const link = await linkTo(page, to);
    if (!link) return null;
    box = await link.scrollIntoViewIfNeeded({ timeout: 2_000 }).then(() => link.boundingBox(), () => null);
  }
  await page.evaluate(([to, words]) => (window as unknown as { watchMove: (to: string, words: boolean) => void }).watchMove(to, words), [to, words] as const);
  // Straight to it and pressed, as a hand that knows the way: nothing was asked ahead.
  await page.mouse.click(box!.x + Math.min(24, box!.width / 2), box!.y + box!.height / 2);
  const seen = () => page.evaluate(() => (window as unknown as { moveSeen: () => { first: number; drawn: number; known: number; long: number[]; blinks: string[]; done: boolean; on: string; shifts: Shift[] } }).moveSeen());
  // A list that asks again puts another line under the hand: that press is not this move.
  if (turns > 1 && (await seen()).on !== to) {
    if (pathOf(page) !== from) await page.goBack();
    await settled(page);
    return go(page, to, words, turns - 1);
  }
  await page.waitForFunction(() => (window as unknown as { moveSeen: () => { done: boolean } }).moveSeen().done, undefined, { timeout: 15_000 }).catch(() => {});
  const { done: _, on: _on, ...move } = await seen();
  return { from, to, ...move, first: Math.round(move.first), drawn: Math.round(move.drawn), known: Math.round(move.known) };
}

/** What somebody would feel of a move. */
const isFelt = ({ first, shifts, blinks }: Went) => first > AT_ONCE || first <= 0 || blinks.length > 0 || sumOf(shifts) >= STILL;
/**
 * What a page waits with is what it showed the last time, and the demo lives: a route that failed asks too often a minute later. And a computer that others use too stops for a moment.
 * So a move that was felt is gone to again, by somebody who has just seen it: what a page does wrong by itself it does each time.
 */
async function goSure(page: Page, to: string, words: boolean): Promise<Went | null> {
  let move = await go(page, to, words);
  for (let turn = 1; turn < 3 && words && move && isFelt(move); turn++) {
    console.log(`${to}, once more: ${move.first} ms before anything new${move.blinks.length ? `, went and came back ${move.blinks[0]!.slice(0, 200)}` : ""}${sumOf(move.shifts) >= STILL ? `, pushed ${move.shifts[0]!.of.slice(0, 200)}` : ""}`);
    await settled(page);
    await page.goBack();
    await settled(page);
    // Without what this visit still knows of it: it has to wait again.
    await page.reload();
    await settled(page);
    move = (await go(page, to, words)) ?? move;
  }
  return move;
}

/** Each place, then its tabs, then the first thing of its list. */
type Stop = { to: string; by: string };
const TOUR: Stop[] = [...EVERY.flatMap((place) => (place.views ?? [place]).map(({ to }) => ({ to, by: place.to }))), ...SECTIONS.map(({ to }) => ({ to, by: "/settings/people" }))].filter(({ to, by }) => !only || only.includes(to) || only.includes(by));
const moves: Move[] = [];
const routeOf = (path: string) => ROUTES.find(({ matches }) => matches.test(path))?.address;

/** What each tab goes through: whole places, so that a list and its things are seen by the same person. */
const PARTS: Stop[][] = Array.from({ length: TABS }, () => []);
for (const by of new Set(TOUR.map((stop) => stop.by))) PARTS.toSorted((a, b) => a.length - b.length)[0]!.push(...TOUR.filter((stop) => stop.by === by));

async function tour(page: Page, TOUR: readonly Stop[], words: boolean) {
  if (!TOUR.length) return;
  const known = (move: Went | null, again = false) => {
    if (!move) return;
    const same = moves.find((one) => one.to === move.to && one.again === again);
    if (!same) moves.push({ ...move, again, never: move.shifts, shifts: [] });
    else if (words) Object.assign(same, { shifts: move.shifts, blinks: move.blinks, ...(!report && { first: move.first }) });
  };
  await page.goto(inPrd(vigie, TOUR.length === 1 && TOUR[0]!.to === "/" ? "/issues" : TOUR[0]!.to === "/" ? "/customers" : "/"));
  await settled(page);
  const ones = new Set<string>();
  for (const { to, by } of TOUR) {
    if (!(await linkTo(page, to))) { await page.goto(inPrd(vigie, by === to ? "/" : by)); await settled(page); }
    if (pathOf(page) === to) { await page.goto(inPrd(vigie, to === by && to.startsWith("/settings") ? "/settings/roles" : "/")); await settled(page); }
    known(await goSure(page, to, words));
    // Nothing is known of a page that was left before its answers.
    if (!words) await settled(page);
    // Seen before in this visit: what it showed is there while it asks again. Only the table says it.
    const aside = by !== to ? by : to === "/" ? "/issues" : "/";
    if (report && (await linkTo(page, aside))) { await go(page, aside, false); known(await go(page, to, words), true); }
    const one = (await page.locator("main a[href^='/']:visible").evaluateAll((all) => all.map((link) => new URL((link as HTMLAnchorElement).href).pathname))).find((path) => { const route = routeOf(path); return route && isOfOne(route) && !ones.has(route); });
    if (!one) continue;
    ones.add(routeOf(one)!);
    known(await goSure(page, one, words));
    if (!words) await settled(page);
    if (!(await linkTo(page, to))) continue;
    await page.goBack();
    await settled(page);
  }
}

/** The worst of a move, so that the first line of the table is the first to mend. */
const weight = ({ first, shifts, blinks, long }: Move) => shifts.reduce((sum, { value }) => sum + value, 0) * 10_000 + blinks.length * 100 + Math.max(0, first - AT_ONCE) + Math.max(0, ...long) / 10;
const sumOf = (shifts: readonly Shift[]) => shifts.reduce((sum, { value }) => sum + value, 0);

test("a page answers a click at once, pushes nothing and never blinks", async () => {
  await Promise.all(pages.map(async (page, i) => {
    if (report) await slow(page);
    await tour(page, PARTS[i]!, false);
    if (!report) await slow(page);
    await tour(page, PARTS[i]!, true);
  }));
  if (report) {
    const lines = moves.toSorted((a, b) => weight(b) - weight(a));
    await Bun.write(report, [`${lines.length} moves, processor ${SLOWER} times slower. ms after the click.`, "", "| From | To | First new image | Page drawn | Answers in place | Pushed, never seen before | Pushed after | Images over 50 ms | Blinks |", "| --- | --- | ---: | ---: | ---: | ---: | ---: | --- | --- |", ...lines.map((one) => `| ${one.from} | ${one.to}${one.again ? ", again" : ""} | ${one.first} | ${one.drawn} | ${one.known} | ${sumOf(one.never).toFixed(4)} | ${sumOf(one.shifts).toFixed(4)} | ${one.long.length ? `${one.long.length}, worst ${Math.max(...one.long)}` : ""} | ${one.blinks.length || ""} |`), "", "## What moved, what blinked", ...lines.filter(({ shifts, never, blinks }) => shifts.length + never.length + blinks.length).flatMap((one) => ["", `### ${one.to}${one.again ? ", again" : ""}`, "", ...one.shifts.map(({ value, at, of }) => `- pushed ${value.toFixed(4)} at ${at} ms: ${of}`), ...one.never.map(({ value, at, of }) => `- the first time, ${value.toFixed(4)} at ${at} ms: ${of}`), ...(one.blinks.length ? [`- blinked: ${one.blinks.slice(0, 12).map((word) => `"${word}"`).join(", ")}${one.blinks.length > 12 ? ` and ${one.blinks.length - 12} more` : ""}`] : [])])].join("\n") + "\n");
    return;
  }
  expect(moves.length).toBeGreaterThanOrEqual(TOUR.length);
  expect(moves.flatMap((one) => [
    ...(one.drawn > 0 ? [] : [`${one.to}: never drawn`]),
    ...(one.first > AT_ONCE || one.first <= 0 ? [`${one.to}: ${one.first} ms before anything new`] : []),
    ...(sumOf(one.shifts) < STILL ? [] : one.shifts).map(({ value, at, of }) => `${one.to}: pushed ${value.toFixed(4)} at ${at} ms, ${of}`),
    ...(one.blinks.length ? [`${one.to}: went and came back, ${one.blinks.slice(0, 5).join(", ")}`] : []),
  ])).toEqual([]);
});
