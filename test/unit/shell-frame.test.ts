import { expect, test } from "bun:test";
import { keep } from "../../server/api/keep.ts";

test("what every tab asks is read once, until it is old", async () => {
  let reads = 0;
  const read = async () => ++reads;
  expect(await Promise.all([keep("a", 50, read), keep("a", 50, read)])).toEqual([1, 1]);
  expect(await keep("b", 50, read)).toBe(2);
  await Bun.sleep(60);
  expect(await keep("a", 50, read)).toBe(3);
});

test("a failure is not kept", async () => {
  await expect(keep("c", 1000, () => Promise.reject(new Error("The store is busy.")))).rejects.toThrow("busy");
  await Bun.sleep(1);
  expect(await keep("c", 1000, async () => "here")).toBe("here");
});
