/** What is known of an object, on the object: it is there for us alone, and never in what the app reads, copies or sends. */
import { expect, test } from "bun:test";
import { notes } from "../../sdk/notes.ts";

test("a note is read, changed and taken away, and one of nothing is there too", () => {
  const known = notes<object, number | undefined>("known");
  const one = {};
  expect([known.has(one), known.get(one)]).toEqual([false, undefined]);
  known.set(one, 1);
  known.set(one, 2);
  expect([known.has(one), known.get(one), known.has({})]).toEqual([true, 2, false]);
  known.delete(one);
  expect([known.has(one), known.get(one)]).toEqual([false, undefined]);
  known.set(one, undefined);
  expect([known.has(one), known.get(one)]).toEqual([true, undefined]);
});
test("two that have the same name know nothing of each other", () => {
  const [here, there] = [notes<object, number>("known"), notes<object, number>("known")];
  const one = {};
  here.set(one, 1);
  expect(there.has(one)).toBe(false);
});
test("the app sees nothing of it, and what is made from the object has none of it", () => {
  const known = notes<object, number>("known", { isCopied: true });
  const one = { total: 3 };
  known.set(one, 1);
  known.set(one, 2);
  expect([Object.keys(one), JSON.stringify(one), known.get(one)]).toEqual([["total"], '{"total":3}', 2]);
  expect([known.has({ ...one }), known.has(Object.assign({}, one)), known.has(Object.create(one))]).toEqual([false, false, false]);
});
test("on what lets nothing be written, and on what is no object, it is safe", () => {
  const known = notes<object, number>("known");
  const [frozen, later] = [Object.freeze({}), {}];
  known.set(frozen, 1);
  known.set(later, 1);
  Object.freeze(later);
  expect([known.get(frozen), known.get(later)]).toEqual([1, 1]);
  known.set(later, 2);
  expect(known.get(later)).toBe(2);
  known.delete(frozen);
  known.delete(later);
  expect([known.has(frozen), known.has(later)]).toEqual([false, false]);
  const refuses = new Proxy({}, { set: () => false, defineProperty: () => false });
  known.set(refuses, 1);
  expect(known.get(refuses)).toBe(1);
  expect([known.get(undefined as never), known.has(null as never)]).toEqual([undefined, false]);
});
