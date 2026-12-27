import { expect, test } from "bun:test";
import { climbs, lags, linesOf, type Machine, serviceFault } from "../../server/api/services.ts";

const machine = (part: Partial<Machine>): Machine => ({ name: "worker-1", service: "worker", version: "a", since: 0, last: 0, beats: [], perMinute: 0, cpu: null, memory: null, loop: null, holds: 0, stopped: false, ...part });
const calm = { lateCalls: 100, lateFailed: 0, lateJobs: 0, lateJobsFailed: 0 };

test("a machine that stopped with nothing in its hands is not a fault", () => {
  expect(serviceFault(calm, [machine({ stopped: true })])).toBeNull();
});
test("a machine silent with work in its hands comes before the calls that fail", () => {
  expect(serviceFault({ ...calm, lateFailed: 50 }, [machine({ name: "worker-2", holds: 3, last: 7 })])).toEqual({ kind: "silent", machine: "worker-2", since: 7, holds: 3 });
});
test("five in a hundred is a fault, and a handful of calls says nothing", () => {
  expect(serviceFault({ ...calm, lateFailed: 5 }, [])).toEqual({ kind: "failing", share: 0.05, of: "calls" });
  expect(serviceFault({ ...calm, lateFailed: 4 }, [])).toBeNull();
  expect(serviceFault({ ...calm, lateCalls: 5, lateFailed: 5 }, [])).toBeNull();
  expect(serviceFault({ ...calm, lateCalls: 0, lateJobs: 30, lateJobsFailed: 10 }, [])).toEqual({ kind: "failing", share: 0.25, of: "jobs" });
});
test("six machines have their own line, a crowd is its highest and its middle", () => {
  const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `api-${i}`, values: [i, null], now: i }));
  expect(linesOf(lines(6))).toHaveLength(6);
  expect(linesOf(lines(40))).toEqual([{ name: "Highest", values: [39, null], now: 39 }, { name: "Middle", values: [20, null], now: 20 }]);
});
test("a heap that comes back down does not only climb", () => {
  expect(climbs(Array.from({ length: 30 }, (_, i) => 100 + i * 4))).toBe(true);
  expect(climbs(Array.from({ length: 30 }, (_, i) => 100 + (i % 10) * 8))).toBe(false);
  expect(climbs([1, 2, 3])).toBe(false);
});
test("one late moment is not a late event loop", () => {
  expect(lags([4, 5, 300, 6, 5, 4])).toBe(false);
  expect(lags([4, 200, 300, null, 250])).toBe(true);
  expect(lags([])).toBe(false);
});
