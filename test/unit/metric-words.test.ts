import { expect, test } from "bun:test";
import { metricWords } from "../../server/answers/metric-words.ts";
import { newestFirst } from "../../server/answers/releases.ts";
import { also, has } from "../../web/src/kit/pick.tsx";
import { tonesOf } from "../../web/src/question/inks.tsx";

const named = (...names: string[]) => names.map((name) => ({ name }));

test("what OpenTelemetry sends has a name a person says, and what the app names itself keeps its own", () => {
  const words = metricWords(named("db.client.connection.count", "orders.paid"));
  expect(words("db.client.connection.count")).toBe("Database connections");
  expect(words("orders.paid")).toBeUndefined();
  expect(words("constructor")).toBeUndefined();
});

test("a server and its containers are told apart from the app that runs on them", () => {
  const words = metricWords(named("process.cpu.utilization", "system.cpu.utilization", "container.cpu.utilization", "system.filesystem.utilization"));
  expect(["process.cpu.utilization", "system.cpu.utilization", "container.cpu.utilization", "system.filesystem.utilization"].map(words)).toEqual(["CPU", "Machine CPU", "Container CPU use", "Disk use"]);
});

test("two that would be called the same keep the names they were sent under", () => {
  const words = metricWords(named("http.server.duration", "http.server.request.duration", "process.cpu.utilization"));
  expect([words("http.server.duration"), words("http.server.request.duration"), words("process.cpu.utilization")]).toEqual([undefined, undefined, "CPU"]);
});

test("the name it was sent under finds it, and is shown only when it is what was typed", () => {
  const one = { label: "Database connections", also: "db.client.connection.count" };
  expect([has(one.label, "DATABASE"), also(one, "database"), also(one, "db.client"), also(one, "")]).toEqual([true, false, true, false]);
});

test("the newest release is the blue line, whatever its rank, and those before it are quiet", () => {
  const lines = [{ id: "a1", values: [3, 4, 5] }, { id: "b2", values: [null, null, 2] }, { id: "c3", values: [0, 1, 0] }];
  const sorted = newestFirst("no-such-place", lines, { start: 0, step: 60_000 });
  expect(sorted.map(({ id }) => id)).toEqual(["b2", "c3", "a1"]);
  expect(sorted.map(({ values }) => values)).toEqual([[null, null, 2], [null, 1, null], [3, 4, 5]]);
  const shades = () => { throw new Error("not asked"); };
  expect(tonesOf([{ label: "b2" }, { label: "c3", old: true }, { label: "a1", old: true }], shades)).toEqual([1, 7, 8]);
});
