import { expect, test } from "bun:test";
import { actsOf, firstOf } from "../../web/src/traces/ways.ts";

const [none, run] = [{ issue: "", task: "", id: "t1", route: "", method: "" }, { task: "tsk_1" }];
const labels = (of: Partial<typeof none>) => actsOf({ ...none, ...of }).map(([, label]) => label);

test("the trace of a job that broke leads to its issue and to its run", () => {
  expect(labels({ ...run, issue: "fp" })).toEqual(["Open issue", "Open run"]);
  expect(labels(run)).toEqual(["Open run"]);
  expect(labels({ route: "/cart", method: "GET" })).toEqual(["Open route"]);
  expect(labels({ issue: "fp", route: "/cart", method: "GET" })).toEqual(["Open issue"]);
  expect(labels({})).toEqual([]);
});

test("an address with a search and no choice shows all of them, the newest first, as it did when it was kept", () => {
  const sums = { request: { traces: 4 }, all: { traces: 9 } };
  const first = (of: Partial<Parameters<typeof firstOf>[0]>) => { const { shown, by } = firstOf({ q: "", is: undefined, sort: undefined, sums, isLive: false, ...of }); return [shown, by]; };
  expect(first({ q: "route:/checkout" })).toEqual(["all", "new"]);
  expect(first({})).toEqual(["request", "slow"]);
  expect(first({ q: "route:/checkout", is: "request", sort: "slow" })).toEqual(["request", "slow"]);
  expect(first({ q: "route:/checkout", sort: "failed" })).toEqual(["all", "failed"]);
  expect(first({ isLive: true })).toEqual(["request", "new"]);
  expect(first({ sums: { request: { traces: 0 }, all: { traces: 9 } } })).toEqual(["all", "slow"]);
});
