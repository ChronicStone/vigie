/**
 * How long each place waits for its data on a store of a million spans: `bun run test:speed`, with what places.e2e.ts needs and
 * the ClickHouse of deploy/. Every question a page asks when it opens is asked twenty more times, and 95 answers in 100 must
 * come within the budget. SPEED_TO=<file> keeps the slowest ones as Markdown.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { type Page } from "playwright-core";
import { EVERY } from "../../web/src/shell/places.ts";
import { keys } from "../support/server-functions.ts";
import { createOwner, ENVIRONMENT, type Running, start } from "./running.ts";

setDefaultTimeout(120_000);
const SPANS = 1_000_000;
const BUDGET = 300;
const TIMES = 20;
const pages = [...new Set(EVERY.flatMap((place) => [place, ...(place.views ?? [])]).map(({ to }) => to))];

type Measured = { page: string; asks: string; p95: number; median: number };
const measured: Measured[] = [];
let vigie: Running;
let page: Page;
let nameOf: Map<string, string>;
let size = "";

/** The same day again and again, a few seconds apart, with traces and runs of their own. A small server has no memory to merge parts and take this in at once, so the merges come after. */
async function grow({ sql }: Running) {
  const few = "SETTINGS max_threads = 1, max_insert_threads = 1, max_block_size = 10000, min_insert_block_size_rows = 10000";
  const own = (map: string, copy: number) => `if(mapContains(${map}, 'task.id'), mapUpdate(${map}, map('task.id', concat(${map}['task.id'], '-${copy}'))), ${map})`;
  await sql(`CREATE TABLE first_spans ENGINE = MergeTree ORDER BY tuple() AS SELECT * FROM spans ${few}`);
  await sql(`CREATE TABLE first_logs ENGINE = MergeTree ORDER BY tuple() AS SELECT * FROM logs ${few}`);
  await sql("SYSTEM STOP MERGES");
  const copies = Math.ceil(SPANS / Number(await sql("SELECT count() FROM first_spans"))) - 1;
  for (let copy = 1; copy <= copies; copy++) {
    const moved = `Timestamp - toIntervalSecond(${copy * 3}) AS Timestamp, if(TraceId = '', '', concat(TraceId, '-${copy}')) AS TraceId`;
    await sql(`INSERT INTO spans ${few} SELECT * REPLACE (${moved}, arrayMap(each -> ${own("each", copy)}, EventsAttributes) AS EventsAttributes) FROM first_spans`);
    await sql(`INSERT INTO logs ${few} SELECT * REPLACE (${moved}, ${own("LogAttributes", copy)} AS LogAttributes) FROM first_logs`);
  }
  await sql("DROP TABLE first_spans");
  await sql("DROP TABLE first_logs");
  await sql("SYSTEM START MERGES");
  const settled = async () => { const parts = await sql("SELECT count() FROM system.parts WHERE active AND database = currentDatabase()"); await Bun.sleep(5000); return parts === await sql("SELECT count() FROM system.parts WHERE active AND database = currentDatabase()") && await sql("SELECT count() FROM system.merges") === "0"; };
  while (!(await settled())) continue;
  const [spans, logs, traces] = (await sql("SELECT (SELECT count() FROM spans), (SELECT count() FROM logs), (SELECT uniq(TraceId) FROM spans)")).split("\t").map((count) => Number(count).toLocaleString("en"));
  size = `${spans} spans, ${logs} log lines and ${traces} traces in 24 hours`;
}

beforeAll(async () => {
  vigie = await start({ hours: 24 });
  await grow(vigie);
  nameOf = new Map([...(await keys())].map(([name, key]) => [key, name]));
  page = await vigie.open();
  await createOwner(page, vigie.setupCode);
}, 600_000);

afterAll(async () => {
  const slowest = measured.toSorted((a, b) => b.p95 - a.p95).slice(0, 10);
  const table = ["| Page | Question | 95 in 100, ms | Median, ms |", "| --- | --- | --- | --- |", ...slowest.map(({ page: at, asks, p95, median }) => `| \`${at}\` | \`${asks}\` | ${p95} | ${median} |`)].join("\n");
  const over = measured.filter(({ p95 }) => p95 > BUDGET).length;
  const said = `${size}. ${measured.length} questions asked by ${pages.length} pages, ${TIMES} times each, one after the other. ${over} over ${BUDGET} ms.\n\n${table}\n`;
  console.log(said);
  if (process.env.SPEED_TO) await Bun.write(process.env.SPEED_TO, `# The ten slowest questions\n\n${said}`);
  await vigie?.stop();
});

for (const to of pages)
  test(to, async () => {
    const asked = new Map<string, Record<string, string>>();
    const listen = (request: { method(): string; url(): string; headers(): Record<string, string> }) => { if (request.method() === "GET" && request.url().includes("/_serverFn/")) asked.set(request.url(), request.headers()); };
    page.on("request", listen);
    await page.goto(`${to}?${new URLSearchParams({ env: ENVIRONMENT, range: "24h" })}`);
    await page.waitForLoadState("networkidle");
    page.off("request", listen);
    // So that the page asks nothing more meanwhile.
    await page.goto("about:blank");

    for (const [url, headers] of asked) {
      const took: number[] = [];
      for (let time = 0; time < TIMES; time++) {
        const from = performance.now();
        const answer = await page.request.get(url, { headers });
        await answer.body();
        took.push(performance.now() - from);
        expect(answer.status()).toBe(200);
      }
      took.sort((a, b) => a - b);
      const key = new URL(url).pathname.split("/").at(-1)!;
      measured.push({ page: to, asks: nameOf.get(key) ?? key, p95: Math.round(took[Math.ceil(TIMES * 0.95) - 1]!), median: Math.round(took[TIMES / 2]!) });
    }
    expect(measured.filter((one) => one.page === to && one.p95 > BUDGET).map(({ asks, p95 }) => `${asks} ${p95} ms`)).toEqual([]);
  });
