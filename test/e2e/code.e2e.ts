/**
 * Every word of code there is, in the theme locked for its kind (DESIGN.md, Reading): on every address, in every panel, menu, tab and dialog it opens, with the demo and with the hardest data, in dark and in light.
 * What each text is, reading.ts recognises by itself. Needs what looks.e2e.ts needs. PLACES=/logs,/jobs reads those alone, CODE=<file> writes what is off as Markdown and fails nothing.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import type { Page } from "playwright-core";
import { hardEvents } from "../support/hard-events.ts";
import { everywhere, inPrd, isOfOne } from "./everywhere.ts";
import { kindOf, readingInBoth, TOKENS } from "./reading.ts";
import { createOwner, ENVIRONMENT, type Running, start } from "./running.ts";

setDefaultTimeout(600_000);
const only = process.env.PLACES?.split(",");
const HARD = "HARD";
/** So many tabs read at once. */
const TABS = 6;

const hard = hardEvents(HARD) as Record<string, unknown>[];
const broke = hard.find((event) => event["task.id"] && JSON.stringify(event.error)?.includes("node_modules"))!;

let vigie: Running;
let pages: Page[];
beforeAll(async () => {
  vigie = await start({ hours: 6, also: HARD });
  await vigie.send(hard);
  const first = await vigie.open({ colorScheme: "dark" });
  await createOwner(first, vigie.setupCode);
  await first.evaluate(() => localStorage.setItem("vigie.theme", "system"));
  const storageState = await first.context().storageState();
  pages = [first, ...(await Promise.all(Array.from({ length: TABS - 1 }, () => vigie.open({ colorScheme: "dark", storageState }))))];
}, 240_000);
afterAll(() => vigie?.stop());

/** What opens something here, or shows another side of it. Not what ends, sends or takes away. */
const OPENS = "main button[aria-haspopup]:visible, main button[aria-expanded=false]:visible, main [role=tab][aria-selected=false]:visible, main [role=radio][aria-checked=false]:visible, main button:visible";
const NOT = /delete|remove|revoke|sign out|resolve|ignore|reset|restart|retry|run |stop|pause|turn |send|cancel|save|load|refresh|approve|refuse|copy|clear|previous|next|close|mute|seen/i;
const WORDS = /^(?:new|add|edit|create|connect|show|open|more|see|invite|change|set|write|view|code|sql|json|raw|compare|others?|alert|filter|columns?)\b/i;

/** So many of one list: a hundred values to narrow by are drawn by one piece. */
const ALIKE = 6;

/** In ms, all tabs together. */
const spent = { read: 0, wait: 0, look: 0 };
/** Its answers are here, and nothing was drawn for a moment. What still arrives is read as it stands: an ink does not wait. */
async function settled(page: Page) {
  const from = performance.now();
  await page.locator("main").waitFor();
  await page.evaluate(() => new Promise<void>((done) => {
    const began = performance.now();
    let last = began;
    const seen = new MutationObserver(() => { last = performance.now(); });
    seen.observe(document.body, { subtree: true, childList: true, characterData: true });
    const look = () => {
      const [now, isBusy] = [performance.now(), document.querySelector("[aria-busy=true]:not([inert] *), [data-unread]") !== null];
      if (now - began > 8_000 || (!isBusy && (now - last > 100 || now - began > 1_500))) { seen.disconnect(); done(); } else setTimeout(look, 25);
    };
    setTimeout(look, 60);
  })).catch(() => {});
  spent.wait += performance.now() - from;
}

/** Reads the page, then each thing it opens. */
async function readAll(page: Page, address: string, environment: string, seen: Set<string>): Promise<Map<string, string>> {
  const off = new Map<string, string>();
  const read = async (where: string) => {
    const from = performance.now();
    for (const { theme, line } of await readingInBoth(page, TOKENS)) if (!off.has(line)) off.set(line, `${where}, ${theme}`);
    spent.read += performance.now() - from;
  };
  const visit = async () => { await page.goto(inPrd(vigie, address, environment)); await settled(page); };
  await visit();
  await read("page");
  // The first line of each list shows its thing beside it.
  const grids = await page.locator("main [role=grid]").count();
  for (let i = 0; i < Math.min(2, grids); i++) {
    const row = page.locator("main [role=grid]").nth(i).locator("[role=row][data-row], [role=row]:has([role=gridcell])").first();
    if (!(await row.count())) continue;
    await row.click({ timeout: 2_000, position: { x: 160, y: 12 } }).catch(() => {});
    await settled(page);
    await read("a line of the list");
  }
  const path = new URL(page.url()).pathname;
  const named = () => page.locator(OPENS).evaluateAll((all) => all.map((one, i) => ({ i, name: (one.getAttribute("aria-label") ?? one.textContent ?? "").trim().slice(0, 60), role: one.getAttribute("role") ?? "button", opens: one.hasAttribute("aria-haspopup") || one.hasAttribute("aria-expanded"), at: one.closest("section, header, form")?.querySelector("h1, h2, h3")?.textContent?.slice(0, 40) ?? "" })));
  const alike = new Map<string, number>();
  for (let turn = 0; turn < 40; turn++) {
    const next = (await named()).find(({ name, role, opens, at }) => (alike.get(`${role} ${at}`) ?? 0) < ALIKE && !NOT.test(name) && (opens || role !== "button" || WORDS.test(name)) && !seen.has(`${path} ${role} ${name.replaceAll(/\d+/g, "#")} ${opens ? at : ""}`));
    if (!next) break;
    seen.add(`${path} ${next.role} ${next.name.replaceAll(/\d+/g, "#")} ${next.opens ? next.at : ""}`);
    alike.set(`${next.role} ${next.at}`, (alike.get(`${next.role} ${next.at}`) ?? 0) + 1);
    await page.locator(OPENS).nth(next.i).click({ timeout: 1_500 }).catch(() => {});
    await settled(page);
    await read(next.name || next.role);
    if (new URL(page.url()).pathname !== path) { await visit(); continue; }
    if (await page.locator("[role=dialog], [role=menu], [role=listbox]").count()) {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(60);
      if (await page.locator("[role=dialog]").count()) await visit();
    }
  }
  return off;
}

const all: { environment: string; address: string; line: string; where: string }[] = [];
/** What a page shows of an environment is not what these show: once is enough. */
const SAME = /^\/(?:settings|services\/connect|alerts\/triggers\/connect)/;
/** They open the most: first, so that no tab ends alone. */
const LONG = /^\/(?:logs|traces|explore|services\/database|services\/providers|issues)$/;
// Which run the lists lead to is not always one that broke: this one did, with the frames of a library under its own.
test("where a job broke, each frame of it", async () => {
  const [page] = pages as [Page];
  const line = page.getByRole("grid", { name: "Logs of a run" }).getByRole("row").last();
  do { await page.goto(inPrd(vigie, `/jobs/runs/${broke["task.id"]}`, HARD)); await settled(page); } while (!(await line.count()));
  await line.click();
  await page.getByRole("button", { name: "3 more frames" }).click();
  await settled(page);
  expect((await readingInBoth(page, TOKENS)).map(({ theme, line: off }) => `${theme}: ${off}`)).toEqual([]);
});

test("every word of code, with the demo and with the hardest data", async () => {
  const began = performance.now();
  const left: { environment: string; route: string; address: string }[] = [];
  const environments = [ENVIRONMENT, HARD];
  const found = await Promise.all(environments.map((environment, i) => everywhere(vigie, pages[i]!, only?.every((place) => !isOfOne(place)), environment)));
  for (const [i, environment] of environments.entries())
    for (const [route, address] of found[i]!)
      if ((!only || only.includes(route)) && !(environment === HARD && SAME.test(route))) left.push({ environment, route, address });
  left.sort((a, b) => Number(LONG.test(b.route)) - Number(LONG.test(a.route)));
  spent.look = performance.now() - began;
  const seen: Record<string, Set<string>> = { [ENVIRONMENT]: new Set(), [HARD]: new Set() };
  const took: string[] = [];
  await Promise.all(pages.map(async (page) => {
    for (let next = left.shift(); next; next = left.shift()) {
      const from = performance.now();
      const { environment, route, address } = next;
      for (const [line, where] of await readAll(page, address, environment, seen[environment]!)) all.push({ environment, address: route, line, where });
      took.push(`${environment} ${route} ${Math.round((performance.now() - from) / 1000)} s`);
    }
  }));
  if (!process.env.CODE) return expect(all.map(({ environment, address, line, where }) => `${environment} ${address}: ${line}  (${where})`)).toEqual([]);
  console.log(`${took.join(", ")}. Found in ${Math.round(spent.look / 1000)} s, read ${Math.round(spent.read / 1000)} s, waited ${Math.round(spent.wait / 1000)} s`);
  await Bun.write(process.env.CODE, reportOf());
});

function reportOf(): string {
  const kinds = [...Map.groupBy(all, ({ line }) => `${line.split(" ")[0]} ${kindOf(line)}`)].toSorted(([, a], [, b]) => b.length - a.length);
  const byPage = [...Map.groupBy(all, ({ address }) => address)].toSorted(([, a], [, b]) => b.length - a.length);
  return [`${all.length} off on ${byPage.length} pages`, "", "| Kind | Off |", "| --- | --- |", ...kinds.map(([kind, lines]) => `| ${kind} | ${lines.length} |`), ...byPage.flatMap(([address, lines]) => ["", `## ${address} ${lines.length}`, "", ...lines.map(({ environment, line, where }) => `- ${environment === HARD ? "hard, " : ""}${where}: ${line}`)])].join("\n") + "\n";
}
