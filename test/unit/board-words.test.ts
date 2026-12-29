import { expect, test } from "bun:test";
import { afterOf } from "../../web/src/boards/after.ts";

test("the name of a figure follows it: lower case, and one or many as it is", () => {
  expect(afterOf("Error", 12, { kind: "number" })).toBe("errors");
  expect(afterOf("Error", 1, { kind: "number" })).toBe("error");
  expect(afterOf("Queries", 34_400, { kind: "number" })).toBe("queries");
  expect(afterOf("Queries", 1, { kind: "number" })).toBe("query");
  expect(afterOf("Receipts made", 1, { kind: "number" })).toBe("receipt made");
  expect(afterOf("Success", 1, { kind: "number" })).toBe("success");
  expect(afterOf("CPU now", 1, { kind: "reading", unit: "%" })).toBe("CPU now");
  expect(afterOf("Jobs that waited", 1, { kind: "duration" })).toBe("jobs that waited");
});
