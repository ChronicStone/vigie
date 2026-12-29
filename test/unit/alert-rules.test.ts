import { describe, expect, test } from "bun:test";
import type { AlertRule } from "../../sdk/v1.ts";
import { endsOn } from "../../server/api/alerts.ts";
import { asksOf } from "../../server/answers/log-ask.ts";
import { closest, quietSuggestion, wouldFire } from "../../server/answers/would-fire.ts";
import type { Metric } from "../../server/boards/catalog.ts";
import { aboutOf, against, asking, at, choiceIn, conditionOf, facing, fits, limited, limitOf, limitSaid, nameOf, ruleOn, settled } from "../../web/src/alerts/limit.ts";
import { askInAddress } from "../../web/src/question/address.ts";
import { usualLine } from "../../web/src/alerts/rule.ts";
import { codeOf, plainName } from "../../web/src/alerts/written.ts";
import { type Choice, FAIL, firstWay } from "../../web/src/question/ask.ts";

const MIN = 60_000;
const four = (values: (number | null)[]) => ({ start: 0, step: MIN, values });

describe("what a line would have caught", () => {
  test("starts past the line, stops back under it, and keeps the furthest", () => {
    expect(wouldFire(four([1, 6, 9, 7, 2, 1, 8]), { at: 5 })).toEqual([{ from: MIN, to: 4 * MIN, top: 9 }, { from: 6 * MIN, to: null, top: 8 }]);
  });
  test("on the line is not past it", () => expect(wouldFire(four([5, 5, 5]), { at: 5 })).toEqual([]));
  test("under a line, the furthest is the lowest", () => expect(wouldFire(four([9, 2, 1, 9]), { at: 3, under: true })).toEqual([{ from: MIN, to: 3 * MIN, top: 1 }]));
  test("a hole neither starts nor ends anything", () => expect(wouldFire(four([1, 6, null, null, 7, 1]), { at: 5 })).toEqual([{ from: MIN, to: 5 * MIN, top: 7 }]));
  test("a short one is let go when it must last", () => {
    expect(wouldFire(four([1, 6, 1, 6, 6, 6, 1]), { at: 5, hold: 3 * MIN })).toEqual([{ from: 3 * MIN, to: 6 * MIN, top: 6 }]);
  });
});

describe("quiet hours", () => {
  test("are offered when it fires at the same hour nearly each time", () => {
    // 23:50, 23:55, 00:05, 00:10, and one at noon.
    expect(quietSuggestion([1430, 1435, 5, 10, 720])).toEqual({ from: 23 * 60 + 45, to: 30, covers: 4 });
  });
  test("not when it fires at any hour, nor from two times", () => {
    expect(quietSuggestion([60, 400, 720, 1100])).toBeNull();
    expect(quietSuggestion([60, 65])).toBeNull();
  });
});

const split = (id: string, label: string, names = [id]): Metric["fields"][number] => ({ id, label, names, use: "split", kind: "text", unit: null });
const metric = (key: string, label: string, fields: Metric["fields"]): Metric => ({ key, label, icon: "chart", description: null, owner: null, group: { id: "x", label: "X" }, fields });
const outcome = split("outcome", "Outcome");
const took: Metric["fields"][number] = { id: "duration", label: "Duration", names: ["duration"], use: "spread", kind: "ms", unit: "ms" };
const requests = metric("all:requests", "Requests", [split("route", "Route", ["method", "route"]), outcome, took]);
const jobs = metric("all:jobs", "Jobs", [split("job", "Job"), outcome, took]);
const queries = metric("all:queries", "SQL queries", [split("route", "Route"), split("job", "Job")]);
const heap = metric("metric:v8.heap.used", "Heap used", [{ id: "value", label: "Value", names: ["value"], use: "spread", kind: "measure", unit: "By" }]);
const all = [requests, jobs, queries, heap];

describe("an alert as the page writes it", () => {
  const search = requests.fields[0]!;
  const failing: Choice = { metric: requests, how: FAIL, by: null, only: [{ field: search, value: "GET /v1/search" }] };
  const rule: AlertRule = { ...ruleOn({ from: "all:requests", where: [{ method: "GET", route: "/v1/search" }], measure: { share: { status: { atLeast: 500 } } } }), above: 5, notify: ["#shop"] };
  const to = (limit: Parameters<typeof limited>[1], from = rule, line: number | null = 5) => limited(from, limit, choiceIn(from, all), { metrics: all, line });

  test("a question is read back as it was asked, and named after it", () => {
    const choice = choiceIn(rule, all)!;
    expect([choice.metric.key, choice.how, choice.only[0]?.value]).toEqual(["all:requests", FAIL, "GET /v1/search"]);
    expect([nameOf(rule, choice), limitSaid(rule, null), conditionOf(rule, aboutOf(choice))]).toEqual(["GET /v1/search fails", "Over 5%", "Requests that fail, GET /v1/search over 5% for 5 min"]);
  });
  test("of two metrics, its name says both and the limit, the one it was given or the one the page drew", () => {
    const two = ruleOn({ from: "all:jobs", measure: { p95: "duration" }, dividedBy: { from: "all:requests", measure: "count" } });
    const choice = choiceIn(two, all)!;
    expect([nameOf(two, choice), nameOf(two, choice, 200), nameOf({ ...two, below: 40 }, choice, 200), nameOf({ ...two, sigma: 3 }, choice)]).toEqual(["Jobs, slowest 5% / Requests", "Jobs, slowest 5% / Requests over 200 ms", "Jobs, slowest 5% / Requests under 40 ms", "Jobs, slowest 5% / Requests far over usual"]);
  });
  test("a percent of two is said in percent, a ratio of two times in nothing, and another second metric starts again", () => {
    const requestsBy = { from: "all:requests", measure: "count" } as const;
    expect([ruleOn({ from: "all:queries", measure: "count", dividedBy: requestsBy, percent: true }).unit, ruleOn({ from: "all:jobs", measure: { p95: "duration" }, dividedBy: requestsBy, percent: true }).unit, ruleOn({ from: "all:jobs", measure: { p95: "duration" }, dividedBy: requestsBy }).unit, ruleOn({ from: "all:jobs", measure: { p95: "duration" }, dividedBy: { from: "all:requests", measure: { p95: "duration" } } }).unit]).toEqual(["%", "%", "ms", undefined]);
    const slow = { ...ruleOn({ from: "all:jobs", measure: { p95: "duration" } }), above: 200 };
    const alone = choiceIn(slow, all)!;
    const inPercent = { ...alone, other: { metric: requests, how: "count", only: [], as: "percent" as const } };
    const next = asking(slow, inPercent, alone);
    expect([next.unit, next.above]).toEqual(["%", undefined]);
    expect(asking({ ...next, above: 40 }, { ...inPercent, only: [{ field: jobs.fields[0]!, value: "receipts.email" }] }, inPercent)).toMatchObject({ unit: "%", above: 40 });
    expect(asking({ ...next, above: 40 }, alone, inPercent)).toMatchObject({ unit: "ms" });
  });
  test("a question in a link may hold one condition alone, and what is no question is left out", () => {
    const from = { from: "all:requests", measure: "count" };
    expect(askInAddress.parse({ ...from, where: { route: "/cart" }, by: "route", dividedBy: { ...from, where: { route: "/" } } })).toEqual({ ...from, where: [{ route: "/cart" }], by: ["route"], dividedBy: { ...from, where: [{ route: "/" }] } } as never);
    for (const none of [{ from: "all:requests" }, { ...from, measure: "p95" }, { ...from, where: "cart" }, { ...from, where: ["cart"] }, { ...from, minus: {} }, "all:requests", null]) expect(askInAddress.optional().catch(undefined).parse(none)).toBeUndefined();
  });
  test("only narrowed, it keeps its limit; another thing starts again, and still tells the same people", () => {
    expect(asking(rule, { ...failing, only: [] }, failing)).toMatchObject({ above: 5, notify: ["#shop"], when: { ask: { from: "all:requests" } } });
    const other = asking(rule, { metric: jobs, how: firstWay(jobs), by: null, only: [] }, failing);
    expect(other).toMatchObject({ notify: ["#shop"], when: { ask: { from: "all:jobs", measure: "count" } } });
    expect([other.above, other.unit]).toEqual([undefined, undefined]);
  });
  test("each of the four kinds of limit, from the same question", () => {
    expect(to("kept")).toMatchObject({ window: "30d", notify: ["#shop"], when: { source: "budget", keep: 99.9, ask: { measure: { share: { status: { below: 500 } } } } } });
    expect(to("each")).toMatchObject({ when: { ask: { from: "all:queries", measure: "count", per: "request" } } });
    expect(to("usual")).toMatchObject({ sigma: 3, when: rule.when });
    expect(to("usual").above).toBeUndefined();
    for (const kind of ["value", "kept", "each", "usual"] as const) expect(limitOf(to(kind))).toBe(kind);
    // Back from the usual, the limit is where the page drew it. Back from what must go well, what is watched is what fails.
    expect(to("value", to("usual"), 4.2)).toMatchObject({ above: 4.2 });
    expect(to("value", to("kept"))).toMatchObject({ unit: "%", when: { source: "question", ask: { measure: { share: { status: { atLeast: 500 } } } } } });
  });
  test("a kind of limit that makes no sense is not offered", () => {
    const level: AlertRule = { when: { source: "question", ask: { from: heap.key, measure: { avg: "value" } } }, above: 1, window: "5m" };
    const kinds = (one: AlertRule) => (["value", "kept", "each", "usual"] as const).filter((kind) => fits(kind, one, choiceIn(one, all)));
    expect(kinds(rule)).toEqual(["value", "kept", "each", "usual"]);
    expect(kinds(level)).toEqual(["value", "usual"]);
    expect(kinds({ when: { source: "address", url: "https://shop.example" }, above: 2, window: "1m" })).toEqual(["value"]);
  });
  test("a limit stays where it was when it fires the other way", () => {
    expect(facing(rule, true, null)).toMatchObject({ below: 5, when: { below: true } });
    expect(facing(facing(rule, true, null), false, null)).toEqual(rule);
    expect(facing(to("usual"), true, null).sigma).toBe(-3);
    expect(at(facing(rule, true, null), 2).below).toBe(2);
  });
  test("against another time, a limit is so many percent more, and not the value it was", () => {
    const more = against(rule, "last week", failing);
    expect([more.above, more.unit, limitSaid(more, null)]).toEqual([50, "%", "50% more"]);
    expect(against(more, "yesterday", failing).above).toBe(50);
    expect(against(more, undefined, failing).above).toBeUndefined();
  });
  test("a limit nobody touched is the one the page drew", () => {
    const { above: _none, ...open } = rule;
    expect(settled(open, 12).above).toBe(12);
    expect(settled(rule, 12).above).toBe(5);
    expect(settled({ ...open, sigma: 3 }, 12).above).toBeUndefined();
  });
  test("the usual line lets the usual pass, and nothing is counted by halves", () => {
    expect(usualLine(Array.from({ length: 100 }, () => 6))).toBe(8);
    expect(usualLine(Array.from({ length: 100 }, () => 0.5))).toBe(1);
    expect(usualLine([1, 2, 3])).toBeNull();
  });
  test("what asks no question has a name too", () => {
    expect(plainName({ when: { source: "oldest-due", kind: "parcelo.ship" }, above: 300, window: "5m" })).toBe("parcelo.ship waits too long");
    expect(plainName({ when: { source: "log-count", where: {}, search: "refused" }, window: "5m" })).toBe("refused");
  });
});

test("the lines of the logs are asked as on the logs page", () => {
  expect(asksOf({ where: { reason: "RATE_LIMITED", "customer.name": "Hotel des Trois" }, search: " refused " })).toBe('reason=RATE_LIMITED customer.name="Hotel des Trois" refused');
  expect(asksOf({ where: {} })).toBe("");
});

test("the file of an alert says the same rule, without what Vigie added", () => {
  const rule: AlertRule = { when: { source: "address", url: "https://shop.example/", monitor: "shop", good: { status: 200 } }, above: 2, unit: "min", window: "1m" };
  const code = codeOf("shop", "Shop does not answer", { ...rule, condition: conditionOf(rule, "shop.example") });
  expect(code).toContain('on: address("https://shop.example/", { status: 200 })');
  expect(code).not.toContain("condition");
  expect(conditionOf(rule, "shop.example")).toBe("No good answer from shop.example for 2 min");
  expect(codeOf("a", "A", { when: { source: "log-count", where: {} }, above: 3, window: "5m" })).toContain('on: "logs"');
});

test("the drawing of an alert that fires ends on what it says, not on the first seconds of a window", () => {
  const share: AlertRule = { when: { source: "route-p95" }, above: 5, unit: "ms", window: "10m" };
  expect(endsOn(share, [18, 17, 0], 16.7)).toEqual([18, 17, 16.7]);
  expect(endsOn(share, [18, 17, 0], null)).toEqual([18, 17, 0]);
  // A level is read each minute: its last value is the one it has.
  expect(endsOn({ when: { source: "oldest-due", kind: "parcelo.ship" }, above: 300, unit: "s", window: "5m" }, [60, 120], 90)).toEqual([60, 120]);
});

test("a limit that never fired still has the days it came closest, one moment of each", () => {
  const start = new Date(2026, 11, 1).getTime();
  const values = Array.from({ length: 96 }, (_, hour) => (hour === 5 ? 8 : hour === 6 ? 13 : hour === 50 ? 21 : hour === 80 ? null : 0));
  expect(closest({ start, step: 3_600_000, values }).map(({ from, top }) => [(from - start) / 3_600_000, top])).toEqual([[50, 21], [6, 13]]);
  expect(closest({ start, step: 3_600_000, values: [99, 97, 98] }, { under: true })).toEqual([{ from: start + 3_600_000, to: start + 2 * 3_600_000, top: 97 }]);
});
