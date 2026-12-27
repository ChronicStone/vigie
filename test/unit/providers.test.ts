import { expect, test } from "bun:test";
import { troubleOf } from "../../server/api/providers.ts";

const MINUTE = 60_000;
const NOW = 1_800_000_000_000;
/** One entry a minute, the last one now. */
const minutes = (list: readonly [asked: number, refused: number, status?: number][]) => list.map(([asked, refused, status = 429], i) => ({ at: NOW - (list.length - 1 - i) * MINUTE, asked, refused, status }));
const calm = Array.from({ length: 60 }, (): [number, number] => [10, 0]);

test("a provider that turns down two calls in three for its pace is in trouble, since the first of them, and still takes 20 a minute", () => {
  const trouble = troubleOf(minutes([...calm, ...Array.from({ length: 30 }, (): [number, number] => [60, 40])]), NOW)!;
  expect(trouble).toMatchObject({ why: "429, too fast", status: 429, since: NOW - 29 * MINUTE, asked: 1800, refused: 1200, allowed: 20 });
});

test("one that is down says no pace", () => {
  expect(troubleOf(minutes([...calm, ...Array.from({ length: 12 }, (): [number, number, number] => [10, 9, 503])]), NOW)).toMatchObject({ status: 503, allowed: null });
});

test("a few bad calls are ours, not the provider's, and what is over is over", () => {
  expect(troubleOf(minutes([...calm, [10, 1], [10, 1], [10, 1]]), NOW)).toBeNull();
  expect(troubleOf(minutes(calm.map(() => [100, 1])), NOW)).toBeNull();
  expect(troubleOf(minutes([[60, 40], [60, 40], ...calm]), NOW)).toBeNull();
});
