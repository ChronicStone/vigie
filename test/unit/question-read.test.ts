import { expect, test } from "bun:test";
import { readOf } from "../../web/src/question/ask.ts";

test("a question no choice can hold is read as it is, and never called All", () => {
  const asked = { from: "requests", by: ["route", "customer"], where: [{ service: ["storefront", "stock"] }, { status: { atLeast: 500 } }], measure: "count" } as const;
  expect(readOf(asked as never, [])).toEqual({ only: "storefront, stock, 500 or more", by: "Route, Customer" });
  expect(readOf({ from: "logs", measure: "count", where: [{ $sql: { texts: ["1"], holes: [] } }] } as never, [])).toEqual({ only: "SQL" });
  expect(readOf({ from: "logs", measure: "count" }, [])).toEqual({});
});
