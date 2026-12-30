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

const lines = () => page.getByRole("grid", { name: "Lines" });
const chart = () => page.getByRole("region", { name: /^Renders per/ });

test("one kind of event is a filter of the lines, with how long its events take", async () => {
  // A period begins on a whole minute, never before what was asked: a minute more, and all of them are inside.
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, from: String(NOW - 3_660_000), to: String(NOW) })}`);
  await page.getByRole("region", { name: "Event", exact: true }).getByRole("checkbox", { name: /^Renders/ }).click();
  await chart().getByText("1,200", { exact: true }).waitFor();
  await chart().getByText(/First byte.*Median.*Slowest 5%/).waitFor();
  expect(search().get("q")).toBe("kind:ssr.render");
  // The number they are about has no column of its own among the lines, so it gets one.
  expect(await lines().getByRole("columnheader").allInnerTexts()).toEqual(["Time", "Level", "Line", "firstByte"]);
  await page.getByRole("region", { name: "Engine", exact: true }).getByRole("checkbox", { name: /^old/ }).waitFor();
  nothingWrong();
});

test("a link kept from before opens the same lines", async () => {
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, kind: "ssr.render", from: String(NOW - 3_660_000), to: String(NOW) })}`);
  await chart().getByText("1,200", { exact: true }).waitFor();
  await page.getByRole("region", { name: "Event", exact: true }).getByRole("checkbox", { name: /^Renders/ }).click();
  await page.getByRole("region", { name: /^Lines per/ }).waitFor();
  expect([search().get("q"), search().get("kind")]).toEqual([null, null]);
  await page.goBack();
  nothingWrong();
});

test("one of them opens over the list: what is unusual in it first, and what ran inside its steps", async () => {
  // The slowest three: slow among those of their place too, so what they share is out of the usual without a doubt.
  const third = sent.map(({ fields }) => Number(fields.firstByte)).toSorted((a, b) => b - a)[2]!;
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, q: `kind:ssr.render firstByte>=${third}`, from: String(NOW - 3_660_000), to: String(NOW) })}`);
  await lines().getByRole("row").nth(1).click();
  const unusual = page.getByRole("group", { name: "Fields" }).locator("section").filter({ has: page.getByRole("button", { name: "Unusual" }) });
  await unusual.getByText("stock.region").waitFor();
  await unusual.getByText("usually eu-west").waitFor();
  await page.getByText(/stock\.forProduct 3 ×/).waitFor();
  const first = search().get("event");
  await page.getByRole("button", { name: "Next line" }).click();
  await page.waitForFunction((id) => new URL(location.href).searchParams.get("event") !== id, first);
  await page.getByText(/stock\.forProduct 3 ×/).waitFor();
  await page.keyboard.press("Escape");
  await unusual.waitFor({ state: "hidden" });
  nothingWrong();
});

test("what the project draws of its own events is in the line", async () => {
  // The demo has the renderers of a first version, one of them for `paynest.*`.
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, q: "paynest.provider=paynest", from: String(NOW - 3_660_000), to: String(NOW) })}`);
  await lines().getByRole("row").nth(1).click();
  await page.getByRole("region", { name: "Paynest", exact: true }).getByRole("definition").getByText("paynest", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  nothingWrong();
});

test("a limit narrows it", async () => {
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, q: "kind:ssr.render", from: String(NOW - 3_660_000), to: String(NOW) })}`);
  await page.getByRole("textbox", { name: "Filter lines" }).fill("firstByte>300");
  await chart().getByText(String(slow), { exact: true }).waitFor();
  nothingWrong();
});

test("a figure is a limit too, in the place of the last one", async () => {
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, q: "kind:ssr.render firstByte>1", from: String(NOW - 3_660_000), to: String(NOW) })}`);
  await chart().getByRole("button", { name: /^Slowest 5%/ }).click();
  await page.waitForFunction(() => /^kind:ssr\.render firstByte>\d+$/.test(new URL(location.href).searchParams.get("q") ?? "") && !location.search.includes("%3E1&"));
  const over = Number(search().get("q")!.split(">")[1]);
  await chart().getByText(String(sent.filter(({ fields }) => Number(fields.firstByte) > over).length), { exact: true }).waitFor();
  nothingWrong();
  // The next test goes on from the slow ones.
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, q: "kind:ssr.render firstByte>300", from: String(NOW - 3_660_000), to: String(NOW) })}`);
});

test("another line in the address opens it, also from inside the lines", async () => {
  const [from, to] = [String(NOW - 3_660_000), String(NOW)];
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, q: "kind:ssr.render firstByte>300", from, to })}`);
  await lines().getByRole("row").nth(1).click();
  const drawer = page.getByRole("button", { name: "Next line" });
  await drawer.waitFor();
  const old = search().get("event")!;
  // A period of its own, far from that line.
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, from: String(NOW - 7_200_000), to: String(NOW - 7_100_000) })}`);
  await page.getByRole("tab", { name: "Lines" }).waitFor();
  await page.evaluate((id) => { const to = new URL(location.href); to.searchParams.set("event", id); history.pushState(history.state, "", to); }, old);
  await drawer.waitFor();
  expect(search().get("event")).toBe(old);
  nothingWrong();
});

test("Back to a line that was open keeps the period, also when the list has it no more", async () => {
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, q: "kind:ssr.render", range: "6h", live: "true" })}`);
  const [drawer, fields] = [page.getByRole("button", { name: "Next line" }), page.getByRole("group", { name: "Fields" })];
  await lines().getByRole("row").nth(1).click();
  await drawer.waitFor();
  const steps = [search()];
  const open = steps[0]!.get("event");
  const its = lines().locator(`[role=row][id$="${open}"]`);
  // Another group is open first: `stages`, the first thing the app says of its own work.
  await fields.getByRole("button", { name: /^Details/ }).click();
  // Twice a list without it, then another line in the last one.
  for (const name of ["engine", "page"]) {
    const field = fields.getByRole("listitem").filter({ has: page.getByText(name, { exact: true }) });
    // Not under the head of the drawer.
    await field.evaluate((node) => node.scrollIntoView({ block: "center" }));
    await field.hover();
    await field.getByRole("button", { name: "Without" }).click();
    await page.waitForFunction((q) => new URL(location.href).searchParams.get("q") !== q, steps.at(-1)!.get("q"));
    await its.waitFor({ state: "detached" });
    steps.push(search());
  }
  expect(steps.map((at) => at.get("event"))).toEqual([open, open, open]);
  await lines().getByRole("row").nth(1).click({ position: { x: 40, y: 8 } });
  await page.waitForFunction((id) => new URL(location.href).searchParams.get("event") !== id, open);
  for (const at of [steps[1]!, steps[0]!]) {
    await page.goBack();
    await page.waitForFunction((q) => new URL(location.href).searchParams.get("q") === q, at.get("q"));
    // Longer than the page needs to look for a line that its list does not have.
    await Bun.sleep(1000);
    expect(String(search())).toBe(String(at));
    await drawer.waitFor();
  }
  await its.waitFor();
  nothingWrong();
  // The next test goes on from the slow ones.
  await page.goto(`/logs?${new URLSearchParams({ env: ENVIRONMENT, q: "kind:ssr.render firstByte>300", from: String(NOW - 3_660_000), to: String(NOW) })}`);
});

test("in groups, each with how many and how long, and a press leads to its lines", async () => {
  await page.getByRole("tab", { name: "Groups" }).click();
  await page.getByRole("button", { name: /^By / }).click();
  await page.getByRole("menuitemcheckbox", { name: "Engine" }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("columnheader", { name: "Over 300 ms" }).waitFor();
  await page.getByRole("tab", { name: "Lines" }).click();
  await lines().getByRole("row").nth(2).waitFor();
  nothingWrong();
});

test("what the slow ones share leads back to them", async () => {
  await page.getByRole("button", { name: "Compare" }).click();
  await page.getByRole("tab", { name: `Slow ${slow}` }).waitFor();
  const rows = page.getByRole("grid", { name: "What they share" }).getByRole("row");
  await rows.filter({ hasText: "stock.region" }).filter({ hasText: "eu-central" }).filter({ hasText: "100%" }).waitFor();
  await page.getByRole("button", { name: `Show ${slow}` }).click();
  await chart().getByText(String(slow), { exact: true }).waitFor();
  expect(search().get("q")).toBe("kind:ssr.render firstByte>300 stock.region=eu-central");
  nothingWrong();
});

test("columns chosen for everyone are there for the next person", async () => {
  await page.getByRole("button", { name: "Columns" }).click();
  const dialog = page.getByRole("dialog", { name: "Columns" });
  await dialog.getByLabel("Find a field").fill("cdn");
  await dialog.getByRole("checkbox", { name: "cdn.pop" }).click();
  await dialog.getByRole("button", { name: "Keep for everyone" }).click();
  await dialog.waitFor({ state: "hidden" });
  await page.getByRole("columnheader", { name: "cdn.pop" }).waitFor();
  expect(search().get("cols")).toBeNull();
  nothingWrong();
});
