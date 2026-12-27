import { afterEach, expect, test } from "bun:test";
import { watchOwnLog } from "../../server/lib/own-log.ts";

const was = { log: console.log, warn: console.warn, error: console.error };
afterEach(() => void Object.assign(console, was));

test("what Vigie writes to its own output holds no secret, also inside an error", () => {
  const lines: string[] = [];
  const keep = (...said: unknown[]) => void lines.push(said.map(String).join(" "));
  Object.assign(console, { log: keep, warn: keep, error: keep });
  watchOwnLog();
  const secret = "Zk9Qw7Lm3Xv5Rt2Bn8Hj4";
  console.log(`Waiting for ClickHouse at http://vigie:${secret}@store:8123…`);
  console.warn("Definition failed:", { headers: { authorization: `Bearer ${secret}` }, id: 7 });
  console.error("GET /api/x:", Object.assign(new Error(`connect postgres://app:${secret}@db/app`), { cause: new Error(`password=${secret}`) }));
  console.error(Object.assign(new Error("left"), { name: "AbortError" }));
  expect(lines).toHaveLength(3);
  expect(lines.join("\n")).not.toContain(secret);
  // What helps to repair it stays.
  expect(lines[0]).toContain("http://vigie:[REDACTED]@store:8123");
  expect(lines[1]).toContain("id: 7");
  expect(lines[2]).toMatch(/connect postgres:\/\/app:\[REDACTED\]@db\/app[\s\S]*own-log\.test\.ts/);
});
