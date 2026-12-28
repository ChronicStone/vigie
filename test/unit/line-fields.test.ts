import { expect, test } from "bun:test";
import { fieldsOf, thrownOf, wherefrom } from "../../web/src/logs/fields.ts";

const line = { body: "GET /v1/cart 200 in 69ms", status: 200, duration: 69, level: "info", service: "shop-api", route: "/v1/cart", taskKind: "" };
const none = () => false;
const names = (attrs: Record<string, string>, row = line, hasPage: (name: string) => boolean = none) => fieldsOf(row, attrs, {}, hasPage).map(([name]) => name);

test("a field that the line says already is not said again, and one that says something else is", () => {
  expect(names({ method: "GET", "route.pattern": "/v1/cart", status: "200", durationMs: "69", service: "shop-api", level: "info" })).toEqual([]);
  expect(names({ status: "201", method: "POST" })).toEqual(["status", "method"]);
  expect(names({ "exception.message": "Refused", "exception.stacktrace": "at a", "error.message": "Another" }, { ...line, body: "Refused" })).toEqual(["error.message"]);
});

test("who and what first, then why, then the rest, and last the machine and what is a record of its own", () => {
  expect(names({ breadcrumbs: "[{}]", host: "api-1", note: "a", reason: "declined", requestId: "r", "user.id": "u", outcome: "failed", "task.key": "parcel:1" }, line, (name) => name === "task.key")).toEqual(["user.id", "task.key", "reason", "outcome", "note", "host", "requestId", "breadcrumbs"]);
});

test("fields of one first word stand together, each by its whole name", () => {
  expect(names({ "db.queries": "4", "cache.hits": "2", "db.rows": "9", other: "1" })).toEqual(["db.queries", "db.rows", "cache.hits", "other"]);
});

test("a line says the route or the job it comes from, when its words do not", () => {
  expect(wherefrom(line)).toBe("");
  expect(wherefrom({ ...line, body: "Stock is low", taskKind: "" })).toBe("/v1/cart");
  expect(wherefrom({ ...line, body: "Refused", route: "", taskKind: "receipts.email" })).toBe("receipts.email");
});

test("what an error says goes over the words of its line, and is said once", () => {
  const job = { ...line, body: "job receipts.email will retry in 292ms", status: 0, duration: 292, level: "error", route: "", taskKind: "receipts.email" };
  expect(thrownOf(job, { "error.message": "Maximum sending rate exceeded" })).toEqual({ says: "Maximum sending rate exceeded", words: "receipts.email will retry" });
  expect(names({ "error.message": "Maximum sending rate exceeded", "error.code": "Throttling" }, job)).toEqual(["error.code"]);
  const thrown = { ...line, body: "TypeError: The price is missing", status: 0, duration: 0, level: "error" };
  expect(thrownOf(thrown, { "error.message": "The price is missing" })).toEqual({ says: "The price is missing", words: "" });
  expect(thrownOf(thrown, {})).toEqual({ says: "TypeError: The price is missing", words: "" });
});
