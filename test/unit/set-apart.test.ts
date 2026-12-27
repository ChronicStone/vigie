import { expect, test } from "bun:test";
import { setApart, type Trait } from "../../server/answers/set-apart.ts";

const many = (n: number, of: (i: number) => Trait[]) => Array.from({ length: n }, (_, i) => of(i));

test("the widest gap first, and what everything has is not said", () => {
  const slow = many(100, (i) => [["host", i < 95 ? "api-2" : "api-1"], ["region", "eu"], ["plan", i < 60 ? "pro" : "free"]]);
  const rest = many(1000, (i) => [["host", i % 4 ? "api-1" : "api-2"], ["region", "eu"], ["plan", i % 3 ? "free" : "pro"]]);
  expect(setApart(slow, rest)).toEqual([
    { field: "host", value: "api-2", inside: 0.95, others: 0.25 },
    { field: "plan", value: "pro", inside: 0.6, others: 0.334 },
  ]);
});

test("a number says from where on", () => {
  const slow = many(100, (i) => [["queries.count", String(i < 90 ? 40 + i : 3)], ["bytes", String(i * 7)]]);
  const rest = many(400, (i) => [["queries.count", String(i % 20)], ["bytes", String((i % 100) * 7)]]);
  expect(setApart(slow, rest)).toEqual([{ field: "queries.count", value: ">=40", inside: 0.9, others: 0 }]);
  expect(setApart(rest, slow)[0]).toMatchObject({ field: "queries.count", value: "<=19", inside: 1 });
});

test("a few traces that happen to share a host prove nothing", () => {
  expect(setApart(many(3, () => [["host", "api-2"]]), many(40, (i) => [["host", `api-${1 + (i % 2)}`]]))).toEqual([]);
  expect(setApart(many(3, () => [["flag", "on"]]), many(40, () => []))).toHaveLength(1);
});

test("two fields with the same value on the same ones are one line", () => {
  expect(setApart(many(20, () => [["job", "label.print"], ["task.name", "label.print"]]), many(20, () => [["job", "mail"]]))).toEqual([{ field: "job", value: "label.print", inside: 1, others: 0 }]);
});

test("ids say nothing, and nothing to compare with says nothing false", () => {
  expect(setApart(many(50, (i) => [["cart", `c${i}`]]), many(50, (i) => [["cart", `d${i}`]]))).toEqual([]);
  expect(setApart([], many(5, () => [["a", "b"]]))).toEqual([]);
});
