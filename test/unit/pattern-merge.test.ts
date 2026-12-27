import { expect, test } from "bun:test";
import { hasPattern, placesOf } from "../../server/api/log-pattern.ts";
import { mergeShapes } from "../../server/lib/pattern-merge.ts";

const row = (pattern: string, lines = 1, level = "info") => ({ pattern, lines, level });
const merged = (rows: ReturnType<typeof row>[]) => mergeShapes(rows, (same, pattern) => ({ level: same[0]!.level, pattern, lines: same.reduce((sum, { lines }) => sum + lines, 0) }));
const line = (body: string) => ({ body, template: "", kind: "log", level: "info" });

test("a name in a line does not make a shape for each person", () => {
  const people = Array.from({ length: 30 }, (_, i) => row(`User ${"abcdefghijklmnopqrstuvwxyzåéîø"[i]} signed in from <n>`, i + 1));
  expect(merged([...people, row("Label printed", 9)])).toEqual([row("User <any> signed in from <n>", 465), row("Label printed", 9)]);
});

test("the names of a few jobs are worth reading", () => {
  expect(merged(["mail", "ship", "bill"].map((job) => row(`Starting ${job} now, attempt <n>`)))).toHaveLength(3);
});

test("levels, lengths and first words keep shapes apart, and so do lines made of values only", () => {
  const many = (of: (i: number) => string) => Array.from({ length: 20 }, (_, i) => row(of(i)));
  expect(merged(many((i) => `${"abcdefghijklmnopqrst"[i]} is done`))).toHaveLength(20);
  expect(merged(many((i) => `<n> ${"abcdefghijklmnopqrst"[i]} <n>`))).toHaveLength(20);
});

test("a merged shape finds its lines again", () => {
  const has = hasPattern("User <any> signed in (from <n>)");
  expect(has(line("User ada signed in (from 12)"))).toBe(true);
  expect(has(line("User ada lovelace signed in (from 12)"))).toBe(false);
});

test.each([
  ["Order <n> paid by <email> in <ms>", 'Order 48,213 paid by ada+1@shop.example in 132 ms', ["48,213", "ada+1@shop.example", "132 ms"]],
  ["User <any> signed in (from <n>)", "User ada signed in (from 12)", ["ada", "12"]],
  ["Webhook <json> read", 'Webhook {"a":{"b":1}} read', ['{"a":{"b":1}}']],
  ["run <id> said <text>", 'run 0198f3c2-7d3e-7a51-9c1c-6f1a2b3c4d5e said "it (really) is"', ["0198f3c2-7d3e-7a51-9c1c-6f1a2b3c4d5e", '"it (really) is"']],
])("the blanks of %s", (pattern, body, values) => expect(new RegExp(placesOf(pattern).reads!).exec(body)?.slice(1)).toEqual(values));

test("a template the app sent names its blanks", () => {
  expect(placesOf("Order {order.id} paid")).toEqual({ reads: null, places: [{ word: "order.id", column: "LogAttributes['order.id']" }] });
});
