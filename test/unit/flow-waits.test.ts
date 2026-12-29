import { expect, test } from "bun:test";
import type { StepFile, Waiting } from "@server/api/process-board.ts";
import type { ShownFact } from "@server/definitions/shown.ts";
import { amountOf, causeOf, lengthOf, longestFirst, plannedAt } from "../../web/src/flows/seen.ts";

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
  expect(plannedAt({ waits: [wait({ state: "scheduled" }), wait({}), wait({ state: "failed" })] })).toBe(1);
  expect(causeOf(wait({ state: "failed", why: "TEMPLATE_MISSING" }), blocked)).toBe("Template missing");
});

test("what one of them is worth is the first amount the project says, and none that is kept from whoever reads", () => {
  const total = { label: "Total", kind: "money", value: 412.6, currency: "EUR" } as ShownFact;
  expect(amountOf([{ label: "Articles", kind: "number", value: 2 } as ShownFact, total])).toBe(total);
  expect(amountOf([{ ...total, hidden: true }])).toBeUndefined();
  expect(amountOf(undefined)).toBeUndefined();
});

test("the longest wait comes first, whatever was tried last and at whichever step", () => {
  const tried = (at: number) => ({ last: { at } }) as Partial<Waiting>;
  const rows = [wait({ key: "new", since: NOW - MINUTE }), wait({ key: "old", since: NOW - 90 * MINUTE, ...tried(NOW - 1000) }), wait({ key: "failed", state: "failed", since: NOW - 30 * MINUTE, ...tried(NOW) })];
  expect(longestFirst(rows.map((one) => ({ wait: one }))).map(({ wait: { key } }) => key)).toEqual(["old", "failed", "new"]);
});
