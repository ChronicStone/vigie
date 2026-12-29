import { describe, expect, test } from "bun:test";
import type { ConsoleResult } from "@server/api/metrics.ts";
import { linesOf, readingOf } from "@web/explore/result.ts";

const AT = Date.UTC(2026, 11, 28, 9);
const resultOf = (columns: [name: string, type: string][], rows: Record<string, unknown>[]) => ({ columns: columns.map(([name, type]) => ({ name, type })), rows }) as unknown as ConsoleResult;
const over = (result: ConsoleResult, per?: number) => linesOf(result, readingOf(result)!, { to: AT + 3 * 60_000, per, title: "Requests" });

describe("what is written by hand is drawn as lines", () => {
  const each = resultOf([["at", "DateTime"], ["route", "String"], ["n", "UInt64"]], [
    { at: AT, route: "/cart", n: 2 }, { at: AT, route: "/search", n: 9 },
    { at: AT + 60_000, route: "/search", n: 8 }, { at: AT + 120_000, route: "/cart", n: 4 }, { at: AT + 120_000, route: "/search", n: 7 },
  ]);

  test("one for each name, the largest first, and a moment without a row holds nothing", () => {
    const { lines, step, start } = over(each);
    expect([start, step]).toEqual([AT, 60_000]);
    expect(lines.map(({ label, values, whole }) => [label, values, whole])).toEqual([["/search", [9, 8, 7], null], ["/cart", [2, null, 4], null]]);
  });

  test("of a count that moment holds zero, and all of it is the sum of the time each number stands for", () => {
    const { lines } = over(each, 120_000);
    // Two a minute read every minute, said for two minutes: half as many in all.
    expect(lines.map(({ values, whole }) => [values, whole])).toEqual([[[9, 8, 7], 12], [[2, 0, 4], 3]]);
  });

  test("one for each number when nothing names the lines, and one alone has the name of the question", () => {
    const rows = [{ at: AT, slow: 3, fast: 1 }, { at: AT + 60_000, slow: 4, fast: 2 }];
    expect(over(resultOf([["at", "DateTime"], ["slow", "Float64"], ["fast", "Float64"]], rows)).lines.map(({ label }) => label)).toEqual(["slow", "fast"]);
    expect(over(resultOf([["at", "DateTime"], ["slow", "Float64"]], rows)).lines.map(({ label }) => label)).toEqual(["Requests"]);
  });
});
