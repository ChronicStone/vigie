import { expect, spyOn, test } from "bun:test";
import { type Counter, SinceLast } from "../../server/ingest/since-last.ts";

const MINUTE = 60_000;
const now = Date.now();
const written = (at: number) => `${new Date(at).toISOString().slice(0, 23).replace("T", " ")}000000`;
const row = (service: string, label: string, value: number, ago: number): Counter => ({ Project: "", Environment: "PRD", ServiceName: service, MetricName: "orders", Attributes: { label, "service.instance.id": "w1" }, TimeUnix: written(now - ago * MINUTE), StartUnix: written(now - 600 * MINUTE), AggregationTemporality: 2, IsMonotonic: true, Value: value });

test("a service with an id in a label pays for it alone", () => {
  const warned = spyOn(console, "warn").mockImplementation(() => {});
  const since = new SinceLast();
  // Two quiet services, heard the longest ago of all.
  since.counter(row("shop", "a", 1_000, 60));
  for (let i = 0; i < 5_000; i++) since.counter(row("stock", `${i}`, 100, 59));
  for (let i = 0; i < 250_000; i++) since.counter(row("leaky", `${i}`, 1, 30 - i / 10_000));
  expect(since.counter(row("shop", "a", 1_300, 1)).Added).toBe(300);
  expect(since.counter(row("stock", "0", 107, 1)).Added).toBe(7);
  // It is said once, by its name, on the page of whoever reads that project.
  expect(since.tooMany("")).toEqual(["leaky"]);
  expect(since.tooMany("another")).toEqual([]);
  expect(warned.mock.calls.map(([said]) => String(said)).filter((said) => said.includes("leaky"))).toHaveLength(1);
  warned.mockRestore();
});
test("many small services cannot push out the others either", () => {
  const warned = spyOn(console, "warn").mockImplementation(() => {});
  const since = new SinceLast();
  since.counter(row("shop", "a", 1_000, 60));
  for (let i = 0; i < 130_000; i++) since.counter(row(`x${i % 2_000}`, `${i}`, 1, 30));
  expect(since.counter(row("shop", "a", 1_300, 1)).Added).toBe(300);
  warned.mockRestore();
});
test("a clock that was hours ahead for one sending stops nothing", () => {
  const since = new SinceLast();
  since.counter(row("shop", "a", 1_000, 5));
  expect([row("shop", "a", 1_010, -120), row("shop", "a", 1_110, 4), row("shop", "a", 1_210, 3)].map((one) => since.counter(one).Added)).toEqual([10, 100, 100]);
});
