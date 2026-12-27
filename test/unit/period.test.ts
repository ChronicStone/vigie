import { expect, test } from "bun:test";
import { clockOf } from "../../server/api/clock.ts";
import { wholeMinutes } from "../../server/lib/period.ts";

const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
const now = Date.UTC(2026, 11, 26, 16, 13, 27, 412);

test("a period begins on a minute, ends now, and is never longer than what was asked", () => {
  for (const long of [5 * MINUTE, HOUR, DAY, 7 * DAY, 30 * DAY]) {
    const { from, to } = wholeMinutes({ from: now - long, to: now }, now);
    expect(from % MINUTE).toBe(0);
    expect(to).toBe(now);
    expect(to - from).toBeLessThanOrEqual(long);
    expect(long - (to - from)).toBeLessThan(MINUTE);
  }
});
test("one that is over keeps its length", () => {
  const { from, to } = wholeMinutes({ from: now - 3 * HOUR, to: now - HOUR }, now);
  expect([from % MINUTE, to % MINUTE, to - from]).toEqual([0, 0, 2 * HOUR]);
});
test("a short one is looked at by the second", () => expect(wholeMinutes({ from: now - MINUTE, to: now }, now)).toEqual({ from: now - MINUTE, to: now }));
test("an hour in sixty steps has steps of a minute", () => expect(clockOf({ env: "PRD", ...wholeMinutes({ from: now - HOUR, to: now }, now) }, 60).step).toBe(MINUTE));
