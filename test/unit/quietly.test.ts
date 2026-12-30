/** What the adapters do inside an app never changes how its work ends. */
import { expect, test } from "bun:test";
import { briefly, quietly, writeBigints } from "../../sdk/quietly.ts";

test("an error of ours is said once and forgotten, now or later", async () => {
  const said: unknown[] = [];
  const { warn } = console;
  console.warn = (...words: unknown[]) => void said.push(...words);
  try {
    const breaks = () => { throw new Error("cannot be written"); };
    expect(quietly(breaks)).toBeUndefined();
    expect(quietly(breaks)).toBeUndefined();
    expect(await quietly(async () => breaks())).toBeUndefined();
    expect(quietly(() => 7)).toBe(7);
  } finally {
    console.warn = warn;
  }
  expect(said).toHaveLength(1);
  expect(said[0]).toMatch(/^\[vigie\] Something about this app could not be sent, and the app goes on: Error at quietly\.test\.ts:\d+$/);
});

test("a bigint is written as text, however deep, and a circle is walked once", () => {
  const event: Record<string, unknown> = { order: { id: 5n, lines: [{ id: 6n }, 7n] }, total: 12 };
  event.self = event;
  writeBigints(event);
  expect(event).toMatchObject({ order: { id: "5", lines: [{ id: "6" }, "7"] }, total: 12 });
});

test("a Vigie that never answers does not hold an app that stops", async () => {
  expect(await briefly(new Promise(() => {}), 10)).toBe(false);
  expect(await briefly(Promise.reject(new Error("refused")), 10)).toBe(true);
  expect(await briefly(undefined)).toBe(true);
});
