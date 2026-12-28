import { expect, test } from "bun:test";
import { readDeclared } from "../../web/src/kit/reading.ts";

test("what an app declared is read without a grammar, and nothing of it is lost", () => {
  const code = '"carts.sweep": {\n  every: "15m",\n  concurrency: 1,\n  serial: true,\n}';
  const lines = readDeclared(code);
  expect(lines.map((line) => line.map(({ text }) => text).join("")).join("\n")).toBe(code);
  expect(lines[1]!.map(({ ink }) => ink)).toEqual(["code-variable", "code-mark", "code-string", "code-mark"]);
  expect([lines[2]![2]!.ink, lines[3]![2]!.ink]).toEqual(["code-number", "code-keyword"]);
});

test("the lines that declare a flow are read as a grammar reads them: what is called, what is written, what is named", () => {
  const code = 'import { page, vigie } from "@vigiejs/sdk";\nvigie.flow("buying", {\n    basket: { on: click("Add to basket") },';
  const lines = readDeclared(code);
  expect(lines.map((line) => line.map(({ text }) => text).join("")).join("\n")).toBe(code);
  const inksOf = (ink: string) => lines.flat().filter((piece) => piece.ink === ink).map(({ text }) => text.trim());
  expect(inksOf("code-function")).toEqual(["flow", "click"]);
  expect(inksOf("code-keyword")).toEqual(["import", "from"]);
  expect(inksOf("code-string")).toEqual(['"@vigiejs/sdk"', '"buying"', '"Add to basket"']);
  expect(inksOf("code-variable")).toEqual(["page", "vigie", "vigie", "basket", "on"]);
});
