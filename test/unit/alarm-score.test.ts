import { expect, test } from "bun:test";
import { scoreOf } from "../../server/api/alarm-score.ts";

const HOUR = 3_600_000;
const fired = [1, 2, 3, 4].map((id) => ({ id, alert_id: "memory-high", started: id * 24 * HOUR }));
const said = (verdict: string, day: number) => ({ target: "memory-high", verdict, at: day * 24 * HOUR });

test("what someone says is about the last time the alarm fired before that", () => {
  expect(scoreOf(fired, [said("expected", 1.5), said("ticket", 3.5)]).get("memory-high")).toEqual({ fired: 4, right: 1, wrong: 1, days: 30 });
});
test("the last word on a firing counts, once", () => {
  expect(scoreOf(fired, [said("ticket", 2.2), said("expected", 2.4)]).get("memory-high")).toMatchObject({ right: 0, wrong: 1 });
});
test("a word said before it ever fired is about none of them", () => {
  expect(scoreOf(fired, [said("expected", 0.5)]).get("memory-high")).toMatchObject({ right: 0, wrong: 0 });
  expect(scoreOf([], [said("expected", 1)]).size).toBe(0);
});
test("a firing someone acted on was right, unless they said it was expected", () => {
  const acted = fired.map((one) => ({ ...one, acted: one.id !== 3 }));
  expect(scoreOf(acted, [said("expected", 4.5)]).get("memory-high")).toEqual({ fired: 4, right: 2, wrong: 1, days: 30 });
});
