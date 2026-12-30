/**
 * What Vigie may cost an app, over the same app without it, on the same machine at the same time:
 *
 *     bun run test:budget                 # needs nothing beside it: the database it asks is a few lines of this folder
 *     bun run test:budget -t hono
 *     PACKED=/folder bun run test:budget  # of packages that are packed already
 *
 * A figure is the middle of `ROUNDS` lives. Memory and size are what they are on any machine. Time is not, so it is counted in
 * what the app itself takes for the same: `cpu: 2` is twice what the bare app takes for a request. When one is passed, the
 * whole table is above, and `bun test/budget/measure.ts` measures one app alone.
 */
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { pack } from "../apps/run/app.ts";
import { appsOf, measure } from "./measure.ts";

const ROUNDS = 5;
type Budget = { /** MB more once it has started, and nobody asks it anything. */ rest: number; /** MB more at 1,000 requests a second. */ busy: number; /** Of them, MB more that are in use. */ alive: number; /** MB more on disk. */ disk: number; /** ms of processor a second, at rest. */ idle: number; /** Times what the bare app takes to start. */ start: number; /** Times what the bare app takes for a request. */ cpu: number; /** Times what the bare app takes for a query. */ query: number };
/**
 * What we want is 10 MB at rest and 25 MB under load, for all of them. What is in use is within that. What is held under load
 * is not: the requests that are over outlive the first collections of Node, which then waits before it takes them. A limit is
 * the highest of ten rounds on GitHub's machines and about a fifth more, so that it says when something gets worse. It goes
 * down with each release, and never up without a word in the changes.
 * A query is dearer beside a bare one on the faster of those machines: 3.2 times there, and 1.8 on the others.
 */
const BUDGETS: Record<string, Budget> = {
  hono: { rest: 25, busy: 150, alive: 15, disk: 5, idle: 4, start: 2.5, cpu: 2.5, query: 3.8 },
  bun: { rest: 20, busy: 65, alive: 15, disk: 5, idle: 4, start: 2, cpu: 2.5, query: 2 },
  nest: { rest: 45, busy: 240, alive: 20, disk: 5, idle: 4, start: 1.5, cpu: 3.5, query: 0 },
  adonis: { rest: 20, busy: 255, alive: 17, disk: 5, idle: 4, start: 1.5, cpu: 4.5, query: 0 },
};

let packed = process.env.PACKED ?? "";
beforeAll(() => void (packed ||= pack()), 120_000);
afterAll(() => {
  if (!process.env.PACKED) rmSync(packed, { recursive: true, force: true });
});

test.each(Object.entries(BUDGETS))("what Vigie costs an app is within its budget: %s", async (name, budget) => {
  const app = appsOf(packed)[name]!;
  const { bare, vigie } = await measure({ ...app, ways: { bare: app.ways.bare!, vigie: app.ways.vigie! } }, { rounds: ROUNDS });
  const more = (key: "rest" | "busy" | "alive" | "disk" | "idle") => vigie![key] - bare![key];
  const times = (key: "startCpu" | "cpu" | "query") => (bare![key] ? (vigie![key] - bare![key]) / bare![key] : 0);
  const costs: Budget = { rest: more("rest"), busy: more("busy"), alive: more("alive"), disk: more("disk"), idle: more("idle"), start: times("startCpu"), cpu: times("cpu"), query: times("query") };
  const [us, ms] = [(value: number) => `${value.toFixed(0)} us`, (value: number) => `${value.toFixed(0)} ms`];
  console.table({ of: budget, is: Object.fromEntries(Object.entries(costs).map(([key, value]) => [key, Number(value.toFixed(2))])) });
  console.log(`${name}: a request ${us(bare!.cpu)} -> ${us(vigie!.cpu)}, a query ${us(bare!.query)} -> ${us(vigie!.query)}, to start ${ms(bare!.startCpu)} -> ${ms(vigie!.startCpu)}, sent ${vigie!.sent.toFixed(0)} B a request`);
  console.log(`each round: ${bare!.costs.map((one, at) => `rest +${(vigie!.costs[at]!.rest - one.rest).toFixed(0)} busy +${(vigie!.costs[at]!.busy - one.busy).toFixed(0)} alive +${(vigie!.costs[at]!.alive - one.alive).toFixed(1)} idle +${(vigie!.costs[at]!.idle - one.idle).toFixed(2)} start ${(vigie!.costs[at]!.startCpu / one.startCpu - 1).toFixed(2)} cpu ${(vigie!.costs[at]!.cpu / one.cpu - 1).toFixed(2)} query ${(vigie!.costs[at]!.query / one.query - 1).toFixed(2)}`).join(" | ")}`);
  // Nothing sent is nothing followed, and costs nothing.
  expect(vigie!.sent).toBeGreaterThan(100);
  expect((Object.keys(budget) as (keyof Budget)[]).filter((key) => costs[key] > budget[key]).map((key) => `${key}: ${costs[key].toFixed(2)}, and it may be ${budget[key]}`)).toEqual([]);
}, 600_000);
