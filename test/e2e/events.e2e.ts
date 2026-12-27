/** Some pages of a shop are slow. From the list of what it sent to what the slow ones share, as someone would go. Needs what places.e2e.ts needs. */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { type Page } from "playwright-core";
import { normalizeLogs } from "../../server/ingest/normalize.ts";
import { otlp, renders, SLOW } from "../support/renders.ts";
import { complaintsOf, createOwner, ENVIRONMENT, type Running, start } from "./running.ts";

setDefaultTimeout(60_000);
let vigie: Running;
let page: Page;
const NOW = Date.now();
const sent = renders(NOW, 1200);
const slow = sent.filter(({ fields }) => Number(fields.firstByte) > SLOW).length;
const search = () => new URL(page.url()).searchParams;
const nothingWrong = () => expect(complaintsOf(page)).toEqual([]);

beforeAll(async () => {
  vigie = await start({ hours: 1 });
  const rows = normalizeLogs(otlp(sent)).map((row: object) => JSON.stringify({ ...row, Environment: ENVIRONMENT }));
  await vigie.sql(`INSERT INTO logs SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n${rows.join("\n")}`);
  page = await vigie.open();
  page.setDefaultTimeout(10_000);
  await createOwner(page, vigie.setupCode);
}, 240_000);
afterAll(() => vigie?.stop());

test("a kind of event has a table of its own, with the figures of all of them", async () => {
  // A period begins on a whole minute, never before what was asked: a minute more, and all of them are inside.
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, from: String(NOW - 3_660_000), to: String(NOW) })}`);
  await page.getByRole("region", { name: "Event", exact: true }).getByRole("button", { name: /^Renders/ }).click();
  await page.getByRole("heading", { name: "Renders" }).waitFor();
  await page.getByRole("tab", { name: /Renders\s*1,200/ }).waitFor();
  expect(await page.getByRole("grid", { name: "Renders" }).getByRole("columnheader").allInnerTexts()).toEqual(["At", "Page", "Engine", "Time", "Cache", "First byte"]);
  nothingWrong();
});

test("a limit narrows it, in red, and says how many", async () => {
  await page.getByRole("textbox", { name: "Filter" }).or(page.getByLabel("Filter")).first().fill("firstByte>300");
  await page.getByRole("tab", { name: `Over 300 ms ${slow}` }).waitFor();
  await page.getByText(`${slow} of 1,200`).waitFor();
  nothingWrong();
});

test("one of them opens beside the list, and the next one after it", async () => {
  await page.getByRole("grid", { name: "Renders" }).getByRole("row").nth(1).click();
  const story = page.getByRole("article");
  await story.getByText("3 ×").waitFor();
  await story.getByRole("button", { name: /stock\.region eu-central/ }).waitFor();
  const first = search().get("event");
  await story.getByRole("button", { name: "Next" }).click();
  await page.waitForFunction((id) => new URL(location.href).searchParams.get("event") !== id, first);
  await story.getByText("3 ×").waitFor();
  // Escape closes it, and the list has the page again.
  await page.keyboard.press("Escape");
  await page.getByRole("tab", { name: `Over 300 ms ${slow}` }).waitFor();
  nothingWrong();
});

test("what the slow ones share leads back to them", async () => {
  await page.getByRole("button", { name: "Compare" }).click();
  await page.getByRole("tab", { name: `Slow ${slow}` }).waitFor();
  const rows = page.getByRole("grid", { name: "What they share" }).getByRole("row");
  await rows.filter({ hasText: "stock.region" }).filter({ hasText: "eu-central" }).filter({ hasText: "100%" }).waitFor();
  await page.getByRole("button", { name: `Show ${slow}` }).click();
  await page.getByText(`${slow} of 1,200`).waitFor();
  expect(search().get("q")).toBe("firstByte>300 stock.region=eu-central");
  nothingWrong();
});

test("columns chosen for everyone are there for the next person", async () => {
  await page.getByRole("button", { name: "Columns" }).click();
  const dialog = page.getByRole("dialog", { name: "Columns" });
  await dialog.getByLabel("Find a field").fill("cdn");
  await dialog.getByRole("checkbox", { name: "cdn.pop" }).click();
  await dialog.getByRole("button", { name: "Keep for everyone" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("columnheader", { name: "Edge" }).waitFor();
  expect(search().get("cols")).toBeNull();
  nothingWrong();
});
