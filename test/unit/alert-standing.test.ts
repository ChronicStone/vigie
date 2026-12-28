import { describe, expect, test } from "bun:test";
import type { AlertRule } from "../../sdk/v1.ts";
import { againstOf, type Checked, saidAfter, sortOf, spentBy, standsOf } from "../../server/api/alert-standing.ts";
import { aboutAsked } from "../../server/lib/asked.ts";
import { filled, limitSaid, nowSaid } from "../../web/src/alerts/against.ts";

/** How far each kind of alert is from its limit, all on one measure: 1 is on it. */
const now = Date.UTC(2026, 11, 26, 12);
const sql = { source: "sql", sql: "SELECT 1" } as const;
const checked = (rule: AlertRule, rest: Partial<Checked> = {}): Checked => ({ rule, value: null, last_checked: now, seen: null, ...rest });
const against = (rule: AlertRule, rest: Partial<Checked> = {}) => againstOf(checked(rule, rest), now);

describe("how much of the way a number has gone", () => {
  const spent = (value: number, goal: number, under = false, share = false, mean?: number) => Number(spentBy({ now: value, goal, under, share, ...(mean !== undefined && { mean }) }).toFixed(2));
  test("over a value", () => expect([spent(0, 5), spent(4, 5), spent(5, 5), spent(14.3, 5)]).toEqual([0, 0.8, 1, 2.86]));
  test("a limit of zero is passed by the first one", () => expect([spent(0, 0), spent(1, 0)]).toEqual([0, 1.3]));
  test("under a value: the less there is, the further it went", () => expect([spent(200, 100, true), spent(100, 100, true), spent(50, 100, true), spent(0, 100, true)]).toEqual([0.5, 1, 2, 5]));
  test("at least one: with one, all is well", () => expect([spent(0, 1, true), spent(1, 1, true)]).toEqual([5, 0]));
  test("under a share: what is missing counts", () => expect([spent(99, 85, true, true), spent(86, 85, true, true), spent(70, 85, true, true)]).toEqual([0.07, 0.93, 2]));
  test("a fall against before", () => expect([spent(-10, -20, true), spent(-20, -20, true), spent(5, -20, true)]).toEqual([0.5, 1, 0]));
  test("far from usual: from the mean on, not from zero", () => expect([spent(100, 200, false, false, 100), spent(150, 200, false, false, 100), spent(40, 200, false, false, 100)]).toEqual([0, 0.5, 0]));
});

describe("how much of its bar is lit", () => {
  const past = (spent: number) => Number(((filled(spent) - filled(1)) / (1 - filled(1))).toFixed(2));
  test("the limit is at the same place on all of them, and what is before it is the way there", () => {
    expect(filled(0)).toBe(0);
    expect(filled(0.5)).toBeCloseTo(filled(1) / 2);
    expect(filled(null)).toBe(0);
  });
  test("past it, how many times over: a little is one block, twice is half, five times is full", () => {
    expect([past(1.01), past(1.1), past(2), past(3.5), past(5), past(400)]).toEqual([0.17, 0.17, 0.5, 0.75, 1, 1]);
  });
  test("two that are not as far over never look the same, but at the end", () => expect([1.5, 2, 3, 4, 5].map(past)).toEqual([0.25, 0.5, 0.67, 0.83, 1]));
});

describe("each kind says its limit and what it is now", () => {
  const says = (of: ReturnType<typeof againstOf>) => [limitSaid(of), nowSaid(of)];
  test("a value", () => {
    expect(says(against({ when: { source: "route-p95" }, above: 1500, unit: "ms", window: "5m" }, { value: 209 }))).toEqual(["1.5 s", "209 ms"]);
    expect(says(against({ when: sql, above: 100, window: "5m" }, { value: 0 }))).toEqual(["100", "0"]);
  });
  test("a share to keep: of what may fail, how much did, or how fast it goes now", () => {
    const rule: AlertRule = { when: { source: "budget", keep: 99, ask: { from: "requests", measure: "count" } }, above: 100, window: "30d" };
    const seen = { kept: 99.5 } as Checked["seen"];
    expect(against(rule, { value: 50, seen })).toEqual({ goal: 99, now: 99.5, unit: "%", spent: 0.5 });
    // Half of it is left, but the last hour burns it at once.
    expect(against(rule, { value: 210, seen }).spent).toBe(2.1);
    expect(says(against(rule))).toEqual(["99%", "Nothing"]);
  });
  test("in each request: the worst of them", () => {
    const rule: AlertRule = { when: { source: "rule-violation", rule: "queries" }, above: 0, window: "1h" };
    expect(says(against(rule, { value: 3, seen: { most: 31, atMost: 20, noun: "query" } as Checked["seen"] }))).toEqual(["20 queries", "31"]);
  });
  test("one that was just written waits, and says nothing that is not known", () => {
    expect(against({ when: sql, above: 5, window: "5m" }, { last_checked: null })).toMatchObject({ now: null, why: "waiting" });
    expect(against({ when: { source: "question", ask: { from: "requests", measure: "count" }, atLeast: 20 }, above: 5, window: "5m" })).toMatchObject({ now: null, why: "few" });
  });
});

test("where one stands: it fires, or nobody is told, or it is close", () => {
  const stands = (spent: number | null, more: Partial<Parameters<typeof standsOf>[0]> = {}) => standsOf({ firing: false, unchecked: false, paused: false, watched: true, clocked: false, sort: "value", against: { goal: 1, now: 1, unit: "", spent }, ...more });
  expect([stands(0.79), stands(0.8), stands(null), stands(0.5, { sort: "kept" })]).toEqual(["quiet", "close", "quiet", "close"]);
  expect([stands(2, { firing: true }), stands(2, { watched: false }), stands(2, { unchecked: true }), stands(2, { firing: true, paused: true })]).toEqual(["firing", "untold", "unchecked", "paused"]);
  // Only time passes: a job that runs each night is not close each evening.
  expect(stands(0.95, { clocked: true })).toBe("quiet");
});

test("the four filters", () => {
  const ask = { from: "requests", measure: "count" } as const;
  expect([sortOf({ source: "address", url: "https://shop.example" }), sortOf({ source: "budget", keep: 99, ask }), sortOf({ source: "question", ask: { ...ask, per: "request" } }), sortOf({ source: "question", ask }), sortOf({ source: "rule-violation", rule: "x" })]).toEqual(["address", "kept", "each", "value", "each"]);
});

test("what stands after a figure", () => {
  const share = (value: object) => saidAfter({ source: "question", ask: { from: "requests", measure: { share: value } } } as AlertRule["when"]);
  expect([share({ status: { above: 499 } }), share({ status: { below: 500 } }), share({ outcome: "failed" })]).toEqual(["of requests fail", "of requests go well", "of requests fail"]);
  expect(saidAfter({ source: "rule-violation", rule: "x" }, "call")).toBe("calls in one request");
});

test("what a question is about, from the same names as Explore", () => {
  const about = (ask: object) => { const { kind, watches } = aboutAsked(ask as Parameters<typeof aboutAsked>[0]); return [kind, watches]; };
  expect(about({ from: "requests", where: [{ method: "POST", route: "/v1/orders/:id/checkout" }], measure: "count" })).toEqual(["service", "POST /v1/orders/:id/checkout"]);
  expect(about({ from: "requests", measure: "count" })).toEqual(["service", "Every route"]);
  expect(about({ from: "jobs", where: [{ job: "parcelo.ship" }], measure: "count" })).toEqual(["queue", "parcelo.ship"]);
});
