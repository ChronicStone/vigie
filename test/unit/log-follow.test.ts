import { expect, test } from "bun:test";
import type { LogListRow } from "../../server/api/logs.ts";
import { follow, joined } from "../../web/src/logs/follow.ts";

const line = (n: number, t = n * 500) => ({ id: `l${n}`, t, body: `line number ${n}` }) as LogListRow;
const lines = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => line(from + i));
const numbers = (rows: readonly LogListRow[]) => rows.map(({ id }) => Number(id.slice(1)));
const until = async (done: () => boolean) => { for (let i = 0; i < 100 && !done(); i++) await Bun.sleep(50); };

/** A store that answers as logRows does: the newest first, a page at a time. */
function scene(stored: () => LogListRow[]) {
  const stream = Object.assign(new EventTarget(), { close: () => {} });
  const seen = { rows: [] as LogListRow[], tooMany: 0, asked: 0 };
  const stop = follow({
    stream, since: 10_000, now: () => 30_000,
    ask: ({ from, to, before = Infinity, limit }) => {
      seen.asked++;
      const rows = stored().filter(({ t }) => t >= from && t <= to && t < before).toSorted((a, b) => b.t - a.t).slice(0, limit);
      return Promise.resolve({ rows, next: rows.length === limit ? rows.at(-1)!.t : null });
    },
    onLines: (rows) => { seen.rows = rows; }, onTooMany: () => { seen.tooMany++; },
  });
  return { seen, stop, open: () => stream.dispatchEvent(new Event("open")), skipped: () => stream.dispatchEvent(new Event("skipped")), send: (rows: LogListRow[]) => stream.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(rows) })) };
}

test("what came between the list and the opening of the stream is there, once, the newest first", async () => {
  const page = scene(() => lines(1, 60));
  page.open();
  page.send(lines(59, 62));
  await until(() => page.seen.rows.length >= 62);
  page.stop();
  expect(numbers(page.seen.rows)).toEqual(numbers(lines(1, 62).toReversed()));
});

test("what was not stored yet when the stream opened comes a moment later", async () => {
  let stored = lines(1, 40);
  const page = scene(() => stored);
  page.open();
  await until(() => page.seen.rows.length === 40);
  stored = lines(1, 60);
  await until(() => page.seen.rows.length === 60);
  page.stop();
  expect(numbers(page.seen.rows)).toEqual(numbers(lines(1, 60).toReversed()));
});

test("a stream that opens again, or left lines out, is filled too", async () => {
  let stored = lines(1, 20);
  const page = scene(() => stored);
  page.open();
  await until(() => page.seen.rows.length === 20);
  stored = lines(1, 30);
  page.open();
  await until(() => page.seen.rows.length === 30);
  stored = lines(1, 40);
  page.skipped();
  await until(() => page.seen.rows.length === 40);
  page.stop();
  expect(page.seen.rows).toHaveLength(40);
});

test("more than one page of missing lines is read to its end, and more than a page can hold begins again", async () => {
  const many = Array.from({ length: 2500 }, (_, i) => line(i, 1000 + i));
  const page = scene(() => many);
  page.open();
  await until(() => page.seen.rows.length === 2500);
  expect(page.seen.rows).toHaveLength(2500);
  page.send(Array.from({ length: 9000 }, (_, i) => line(10_000 + i, 20_000 + i)));
  await until(() => page.seen.tooMany > 0);
  page.stop();
  expect(page.seen.tooMany).toBeGreaterThan(0);
});

test("a line that arrives late takes its place by its time", () => {
  expect(numbers(joined([line(5), line(3)], [line(4), line(3)]))).toEqual([5, 4, 3]);
});
