import { expect, test } from "bun:test";
import { partsOf, statementName, stepsOf } from "../../server/api/parts.ts";
import { changeOf, faultOf } from "../../server/api/routes.ts";
import type { SpanRow } from "../../server/api/traces.ts";

const quiet = { calls: 400, failed: 0, lateCalls: 80, lateFailed: 0, lateP95: 100, beforeP95: 95, most: 3, took: 80, database: 12 };

test("a route is wrong only for something that happens now", () => {
  expect(faultOf(quiet)).toBeNull();
  // Two failures this morning are the past, and one in a thousand is a bad minute.
  expect(faultOf({ ...quiet, failed: 40 })).toBeNull();
  expect(faultOf({ ...quiet, failed: 3, lateCalls: 3000, lateFailed: 3 })).toBeNull();
  expect(faultOf({ ...quiet, failed: 40, lateFailed: 9 })).toEqual({ kind: "failing", n: 40 });
    // Two calls a minute: one error in the last quarter of an hour, after a dozen in the hour, is not over.
    expect(faultOf({ ...quiet, calls: 130, failed: 13, lateCalls: 18, lateFailed: 1 })).toEqual({ kind: "failing", n: 13 });
    expect(faultOf({ ...quiet, calls: 130, failed: 1, lateCalls: 18, lateFailed: 1 })?.kind).not.toBe("failing");
});

test("a repeated query counts once it costs something", () => {
  expect(faultOf({ ...quiet, most: 44, database: 60 })).toEqual({ kind: "queries", n: 44 });
  expect(faultOf({ ...quiet, most: 44, database: 9 })).toBeNull();
});

test("slower needs enough calls on both sides, and a wait someone feels", () => {
  expect(faultOf({ ...quiet, lateP95: 285 })).toEqual({ kind: "slower", times: 3 });
  expect(faultOf({ ...quiet, lateP95: 285, lateCalls: 4 })).toBeNull();
  expect(faultOf({ ...quiet, beforeP95: 4, lateP95: 12 })).toBeNull();
});

test("a release is named only if the figures moved after it", () => {
  const side = { calls: 300, failed: 0, p95: 90, queries: 4 };
  const [before, after] = [{ ...side, version: "a", at: 1_000 }, { ...side, version: "b", at: 5_000 }];
  expect(changeOf([before, after], 2_000)).toMatchObject({ version: "b", slower: false, failing: false, queries: false });
  expect(changeOf([before, { ...after, queries: 44, p95: 320 }], 2_000)).toMatchObject({ slower: true, queries: true, failing: false });
  // Out before the period began: nothing to compare with.
  expect(changeOf([before, after], 6_000)).toBeNull();
  expect(changeOf([{ ...before, calls: 3 }, after], 2_000)).toBeNull();
});

test("waits made at the same time share the time that went by", () => {
  expect(partsOf(100, { database: 30, provider: 50 })).toEqual({ code: 20, database: 30, provider: 50, cache: 0 });
  expect(partsOf(100, { database: 150, provider: 50 })).toEqual({ code: 0, database: 75, provider: 25, cache: 0 });
});

test("a statement is called by what it touches", () => {
  expect(statementName('SELECT * FROM "shop"."order_line" WHERE id = $1')).toBe("SELECT order_line");
  expect(statementName("insert into cart_line (id) values ($1)")).toBe("INSERT cart_line");
  expect(statementName("SELECT 1")).toBe("SELECT 1");
});

test("the same statement asked again and again is one step", () => {
  const span = (id: string, parent: string, start: number, duration: number, more: Partial<SpanRow> = {}): SpanRow => ({ id, parent, name: id, start, duration, service: "api", kind: "Internal", status: "Unset", statement: "", hash: "0", peer: "", attrs: {}, ...more }) as SpanRow;
  const asked = (n: number) => span(`q${n}`, "show", 1010 + n * 5, 4, { statement: "SELECT * FROM price WHERE id = $1", hash: "7" });
  const { steps, lasted } = stepsOf([span("root", "", 1000, 100), span("show", "root", 1002, 96, { attrs: { "code.function.name": "Cart.show" } }), ...Array.from({ length: 10 }, (_, n) => asked(n))]);
  expect(lasted).toBe(100);
  expect(steps.map(({ name, times }) => [name, times])).toEqual([["Cart.show", 1], ["SELECT price", 10]]);
  expect(steps[1]!.duration).toBe(40);
  // Its own time, without the ten queries it waited for.
  expect(steps[0]!.duration).toBeCloseTo(96 - 40, 0);
});
