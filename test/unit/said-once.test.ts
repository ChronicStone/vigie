import { expect, spyOn, test } from "bun:test";
import { drain } from "../../sdk/drain.ts";
import { measureProcess } from "../../sdk/outside.ts";
import { followSends } from "../../sdk/redis.ts";

/** What went wrong in what is ours, once, and the app went on. */
async function saidOf(does: () => unknown): Promise<string[]> {
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  try {
    for (let i = 0; i < 2; i++) await does();
    return warn.mock.calls.map(String);
  } finally {
    warn.mockRestore();
  }
}
const broken = (name: string) => Object.assign(new Error("ours"), { name });

test("events that cannot be written", async () => {
  const how = { url: "http://vigie.example", write: () => { throw broken("Unwritable"); }, post: async () => ({ status: 200 }), size: { now: 10, most: 10 } };
  expect(await saidOf(() => drain([{}, {}], how))).toEqual(["[vigie] Unwritable: left out."]);
});

test("a step of Redis that cannot be begun, and its command goes on", async () => {
  class Redis { sendCommand() { return "OK"; } }
  followSends(Redis, () => { throw broken("NoStep"); });
  expect(await saidOf(() => expect(new Redis().sendCommand(...([{ name: "get", args: ["a"] }] as unknown as []))).toBe("OK"))).toEqual([expect.stringContaining("and the app goes on: NoStep")]);
});

test("a process that cannot be measured", async () => {
  let measure = (_: object) => {};
  const meter = { createObservableCounter: () => ({}), createObservableGauge: () => ({}), addBatchObservableCallback: (run: typeof measure) => void (measure = run) };
  measureProcess(meter as never, 4, { memory: () => { throw broken("NoMemory"); } });
  expect(await saidOf(() => measure({ observe() {} }))).toEqual([expect.stringContaining("and the app goes on: NoMemory")]);
});
