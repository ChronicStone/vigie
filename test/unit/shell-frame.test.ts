import { expect, test } from "bun:test";
import { type Reading, reading } from "../../server/access/reading.ts";
import { keep } from "../../server/api/keep.ts";

test("what every tab asks is read once, until it is old", async () => {
  let reads = 0;
  const read = async () => ++reads;
  expect(await Promise.all([keep("a", 50, read), keep("a", 50, read)])).toEqual([1, 1]);
  expect(await keep("b", 50, read)).toBe(2);
  await Bun.sleep(60);
  expect(await keep("a", 50, read)).toBe(3);
});

test("two who may not read the same never share an answer, and two who may do", async () => {
  let reads = 0;
  const asks = (what: Reading) => reading(what, () => keep("who reads", 1000, async () => ++reads));
  const shop = { id: "shop", dataKey: "shop" };
  const both = { project: shop, environments: new Set(["PRD", "STG"]) };
  const others: Reading[] = ["everything", "nothing", { project: shop, environments: null }, { project: shop, environments: new Set(["STG"]) }, { ...both, project: { id: "bakery", dataKey: "bakery" } }, { ...both, people: "shown" }, { ...both, people: new Set(["STG"]) }];
  const first = await asks(both);
  const said = [first, ...(await Promise.all(others.map(asks)))];
  expect(new Set(said).size).toBe(said.length);
  expect(await asks({ project: shop, environments: new Set(["STG", "PRD"]), people: new Set() })).toBe(first);
});

test("a failure is not kept", async () => {
  await expect(keep("c", 1000, () => Promise.reject(new Error("The store is busy.")))).rejects.toThrow("busy");
  await Bun.sleep(1);
  expect(await keep("c", 1000, async () => "here")).toBe("here");
});
