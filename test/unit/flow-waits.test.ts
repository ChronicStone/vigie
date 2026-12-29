import { expect, test } from "bun:test";
import type { StepFile, Waiting } from "@server/api/process-board.ts";
import { causeOf, lengthOf } from "../../web/src/flows/seen.ts";

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const wait = (more: Partial<Waiting>): Waiting => ({ key: "order_1", name: "order_1", customer: "", thing: null, since: NOW - 5 * MINUTE, late: false, state: "waiting", why: "", last: null, ...more });
const blocked = { blocker: { kind: "worker", name: "worker-2", why: "silent", since: NOW - MINUTE } } as unknown as StepFile;

test("a step that is planned for later says when, and not for how long it waits", () => {
  expect(lengthOf(wait({ state: "scheduled", since: NOW + 40 * MINUTE }), NOW)).toBe("in 40 min");
  // Its hour is there and nobody took it yet.
  expect(lengthOf(wait({ state: "scheduled", since: NOW - 1000 }), NOW)).toBe("planned");
  expect(lengthOf(wait({}), NOW)).toBe("5 min");
});

test("nobody holds up a step that is planned for later", () => {
  expect(causeOf(wait({ state: "scheduled", since: NOW + 40 * MINUTE }), blocked)).toBeNull();
  expect(causeOf(wait({}), blocked)).toBe("worker-2: silent");
  expect(causeOf(wait({ state: "failed", why: "TEMPLATE_MISSING" }), blocked)).toBe("Template missing");
});
