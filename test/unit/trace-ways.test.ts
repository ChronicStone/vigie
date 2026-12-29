import { expect, test } from "bun:test";
import { actsOf } from "../../web/src/traces/ways.ts";

const [none, run] = [{ issue: "", task: "", id: "t1", route: "", method: "" }, { task: "tsk_1" }];
const labels = (of: Partial<typeof none>) => actsOf({ ...none, ...of }).map(([, label]) => label);

test("the trace of a job that broke leads to its issue and to its run", () => {
  expect(labels({ ...run, issue: "fp" })).toEqual(["Open issue", "Open run"]);
  expect(labels(run)).toEqual(["Open run"]);
  expect(labels({ route: "/cart", method: "GET" })).toEqual(["Open route"]);
  expect(labels({ issue: "fp", route: "/cart", method: "GET" })).toEqual(["Open issue"]);
  expect(labels({})).toEqual([]);
});
