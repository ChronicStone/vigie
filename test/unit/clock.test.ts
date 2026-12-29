import { expect, test } from "bun:test";
import { Glob } from "bun";
import { join } from "node:path";
import { agedSince } from "../../server/api/clock.ts";
import { clockFrom } from "@web/lib/clock.ts";
import { RANGES } from "@web/lib/scope.ts";

const START = 1_800_000_000_000;
/** How many times an open tab asks again in ten minutes. */
function movesIn(period: number | null, live = false, hidden = false) {
  let time = START;
  let moves = 0;
  const clock = clockFrom(() => time, () => hidden);
  clock.setPace(period, live);
  clock.subscribe(() => moves++);
  for (; time < START + 600_000; time += 5000) clock.tick();
  return moves;
}

test("a tab asks again at the pace of its period, and not at all when the period has an end or nobody looks", () => {
  expect(movesIn(RANGES["1h"])).toBeGreaterThan(35);
  expect(movesIn(RANGES["30d"])).toBeLessThanOrEqual(2);
  expect(movesIn(RANGES["1h"], true)).toBeGreaterThan(110);
  expect(movesIn(null)).toBe(0);
  expect(movesIn(RANGES["1h"], true, true)).toBe(0);
});

test("whoever comes back, or opens something, sees this moment even over thirty days", () => {
  let [time, hidden] = [START, true];
  const clock = clockFrom(() => time, () => hidden);
  clock.setPace(RANGES["30d"], false);
  time += 120_000;
  clock.wake();
  expect(clock.now()).toBe(START);
  hidden = false;
  clock.tick();
  expect(clock.now()).toBe(START);
  clock.wake();
  expect(clock.now()).toBe(START + 120_000);
});

test("what somebody did is in the page right after", () => {
  let time = START + 14_000;
  const clock = clockFrom(() => time, () => false);
  expect(clock.now()).toBe(START);
  clock.acted();
  expect(clock.now()).toBeGreaterThanOrEqual(time);
  const then = clock.now();
  for (; time < START + 60_000; time += 5000) {
    clock.tick();
    expect(clock.now()).toBeGreaterThanOrEqual(then);
  }
});

test("what waits now since then waited already at each step since: no curve says less than the figure beside it", () => {
  const clock = { start: 0, step: 10 };
  // The gauge began again at the fourth step, and says nothing in the fifth.
  expect(agedSince([5, 5, 40, 1, null, 9], clock, 57, 33)).toEqual([5, 5, 40, 16, 26, 33]);
  // What waited longer is done since: the last step is what waits now.
  expect(agedSince([null, 60, 70], clock, 30, 12)).toEqual([null, 60, 12]);
  // The period goes on after the last whole step: the chart and the figure beside it still say one wait.
  expect(agedSince([null, null, null], clock, 38, 30)).toEqual([2, 12, 30]);
  expect(agedSince([5, null, 0], clock, 25, 0)).toEqual([5, null, 0]);
  // A gauge that counts the same wait from a little earlier: the curve does not rise and fall for it.
  expect(agedSince([null, 9, 21, 32, 40], clock, 50, 40)).toEqual([null, 10, 20, 30, 40]);
  expect(agedSince([0, 8, 18, 28], clock, 40, 25)).toEqual([0, 5, 15, 25]);
  // What waited before it is another wait, and stays.
  expect(agedSince([30, 0, 8, 18, 28], clock, 50, 25)).toEqual([30, 0, 5, 15, 25]);
  expect(agedSince([null, 117, 127, null, null], { start: 0, step: 10 }, 45, 130)).toEqual([95, 105, 115, 125, 130]);
});

/** Outside of what draws: before a page, in an effect, at a press. */
const NOT_DRAWING: Record<string, number> = { "routes/_app.tsx": 1, "routes/_app.approvals.$id.tsx": 1, "shell/nothing.tsx": 2, "boards/draft.ts": 1 };
test("nothing reads the time while it draws: the now of the page is the same for all of it", async () => {
  const web = join(import.meta.dir, "../../web/src");
  const read: string[] = [];
  for await (const file of new Glob("**/*.{ts,tsx}").scan(web)) {
    const lines = (await Bun.file(join(web, file)).text()).split("\n").filter((line) => /Date\.now\(\)|new Date\(\)/.test(line));
    // How a moment is said takes a now, and is of this second when it gets none. What is kept from the first drawing was read once.
    const left = lines.filter((line) => !/^export (const|function) .*\bnow = Date\.now\(\)/.test(line) && !/useState\(\(\) => .*Date\.now\(\)/.test(line));
    if (left.length !== (NOT_DRAWING[file] ?? 0)) read.push(`${file}: ${left.map((line) => line.trim().slice(0, 100)).join(" | ")}`);
  }
  expect(read).toEqual([]);
});
