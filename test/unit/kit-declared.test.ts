import { expect, test } from "bun:test";
import { readDeclared } from "../../web/src/kit/reading.ts";

test("what an app declared is read without a grammar, and nothing of it is lost", () => {
  const code = '"carts.sweep": {\n  every: "15m",\n  concurrency: 1,\n  serial: true,\n}';
  const lines = readDeclared(code);
  expect(lines.map((line) => line.map(({ text }) => text).join("")).join("\n")).toBe(code);
  expect(lines[1]!.map(({ ink }) => ink)).toEqual(["code-variable", "code-mark", "code-string", "code-mark"]);
  expect([lines[2]![2]!.ink, lines[3]![2]!.ink]).toEqual(["code-number", "code-keyword"]);
});
