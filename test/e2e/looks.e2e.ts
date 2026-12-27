/**
 * Every page there is, measured against DESIGN.md at four widths, in dark and in light: sizes, contrast, hues, rows of one height, nothing broken in two, one white button.
 * Every word of code is in the ink of its kind and in mono: there, nothing is ever off (reading.ts). What else is off today is counted in looks.json, and only goes down. The pages are found as a person finds them: from the places, through the links and the first row of each list.
 * Needs CLICKHOUSE_URL, Chrome and `bun run build`. PLACES=/logs,/jobs measures those alone, SHOTS=<folder> keeps a picture of each, LOOKS=write writes the counts.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "playwright-core";
import { offOf } from "./bar.ts";
import { everywhere, inPrd, isOfOne, ROUTES, settled } from "./everywhere.ts";
import { readingOf, TOKENS } from "./reading.ts";
import { complaintsOf, createOwner, type Running, start } from "./running.ts";

setDefaultTimeout(90_000);
const only = process.env.PLACES?.split(",");
const [shots, writes] = [process.env.SHOTS, process.env.LOOKS === "write"];
const kept = join(import.meta.dir, "looks.json");
type Counts = Record<string, Record<string, number>>;
const most = JSON.parse(readFileSync(kept, "utf8")) as Counts;
const WIDTHS = [1440, 1100, 768, 375];

let vigie: Running;
let page: Page;
let found: Map<string, string>;
async function visit(address: string) {
  await page.goto(inPrd(vigie, address));
  await settled(page);
}

beforeAll(async () => {
  vigie = await start({ hours: 6 });
  page = await vigie.open({ colorScheme: "dark" });
  await createOwner(page, vigie.setupCode);
  await page.evaluate(() => localStorage.setItem("vigie.theme", "system"));
  if (shots) mkdirSync(shots, { recursive: true });
  found = await everywhere(vigie, page, only?.every((place) => !isOfOne(place)));
}, 600_000);
afterAll(async () => {
  await vigie?.stop();
  if (writes) writeFileSync(kept, `${JSON.stringify(Object.fromEntries(Object.entries({ ...(only && most), ...now }).filter(([, kinds]) => Object.keys(kinds).length).toSorted(([a], [b]) => a.localeCompare(b))), null, 1)}\n`);
});

test("every word of code in the finder has the ink of its kind", async () => {
  await visit("/");
  for (const width of [1440, 375])
    for (const colorScheme of ["dark", "light"] as const) {
      await page.setViewportSize({ width, height: 900 });
      await page.emulateMedia({ colorScheme });
      for (const words of ["orders", "receipts", "select", "paynest"]) {
        await page.keyboard.press("ControlOrMeta+k");
        const field = page.getByRole("dialog").getByRole("combobox");
        await field.fill(words);
        await page.waitForTimeout(900);
        expect(await page.getByRole("option").count()).toBeGreaterThan(0);
        expect((await readingOf(page, TOKENS)).map((line) => `${line}  (${words}, ${width} ${colorScheme})`)).toEqual([]);
        await page.keyboard.press("Escape");
        await field.waitFor({ state: "detached" });
      }
    }
});

const now: Counts = {};
for (const { address } of ROUTES.filter((route) => !only || only.includes(route.address)))
  test(address, async () => {
    const to = found.get(address);
    if (!to) return console.log(`not reached: ${address}`);
    complaintsOf(page);
    await page.emulateMedia({ colorScheme: "dark" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await visit(to);
    const [off, misread] = [new Map<string, string[]>(), new Map<string, string[]>()];
    const add = (to: Map<string, string[]>, line: string, where: string) => to.set(line, [...(to.get(line) ?? []), where]);
    for (const width of WIDTHS)
      for (const colorScheme of ["dark", "light"] as const) {
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ colorScheme });
        await page.waitForTimeout(250);
        for (const line of await offOf(page)) add(off, line, `${width} ${colorScheme}`);
        for (const line of await readingOf(page, TOKENS)) add(misread, line, `${width} ${colorScheme}`);
        if (shots) await page.screenshot({ path: join(shots, `${address.slice(1).replaceAll("/", "_") || "home"}-${width}-${colorScheme}.png`) });
      }
    for (const complaint of complaintsOf(page)) off.set(`ERROR ${complaint}`, ["any"]);
    const kinds = Map.groupBy(off.keys(), (line) => /^[A-Z ]+(?= )/.exec(line)![0].trim());
    now[address] = Object.fromEntries([...kinds].map(([kind, lines]) => [kind, lines.length]));
    const told = (lines: Map<string, string[]>) => [...lines].map(([line, where]) => `${line}  (${where.length === 6 ? "everywhere" : where.join(", ")})`);
    const said = told(off);
    if (writes || process.env.LOOKS === "say") return console.log([address, ...said, ...told(misread)].join("\n   "));
    expect(told(misread)).toEqual([]);
    expect([...kinds].filter(([kind, lines]) => lines.length > (most[address]?.[kind] ?? 0)).flatMap(([kind]) => said.filter((line) => line.startsWith(kind)))).toEqual([]);
  });
