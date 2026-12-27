import { describe, expect, test } from "bun:test";
import { maskingOf } from "../../server/lib/redact.ts";
import { fillMessage, fillWhy, ownWhy } from "../../server/ingest/why.ts";

const filled = (LogAttributes: Record<string, string>, SeverityText = "info") => {
  const fields = { ...LogAttributes };
  fillWhy({ SeverityText, LogAttributes: fields }, maskingOf());
  return fields;
};
const why = (fields: Record<string, string>, level?: string) => filled(fields, level).why;

describe("the cause of a line that failed", () => {
  test("is the field that was refused, however the validator says it", () => {
    const failed = { status: "422", "error.message": "Validation failure" };
    expect(why({ ...failed, invalid: "email:required" })).toBe("Refused: email (required)");
    expect(why({ ...failed, "error.messages": JSON.stringify([{ field: "lines.0.count", rule: "min", message: "The count must be 1" }]) })).toBe("Refused: lines.0.count (min)");
    expect(why({ ...failed, "error.issues": JSON.stringify([{ path: ["customer", "email"], code: "invalid_string" }]) })).toBe("Refused: customer.email (invalid_string)");
    expect(why({ ...failed, "error.messages": JSON.stringify(["email must be an email", "age must be a number, not a word"]) })).toBe("Refused: email must be an email, age must be a number, not a word");
    expect(why({ ...failed, invalid: "a:required, b:required, c:required, d:min, e:max" })).toBe("Refused: a (required), b (required), c (required) and 2 more");
    // Cut on the way, or not a list of fields at all.
    for (const odd of ['[{"field":', "[1, null, {}]", "true", "3"]) expect(why({ ...failed, "error.messages": odd })).toBe("Validation failure");
  });

  test("is the error, then the reason, then how it ended", () => {
    expect(why({ "error.why": "The key is old", "error.message": "401" }, "error")).toBe("The key is old");
    expect(why({ "exception.message": "\n  boom \n at x" }, "error")).toBe("boom");
    expect(why({ outcome: "skipped", "taskOutcome.type": "SKIP", "taskOutcome.reason": "Already sent" })).toBe("Already sent");
    expect(why({ status: "403", outcome: "denied", reason: "E_FORBIDDEN" })).toBe("E_FORBIDDEN");
    expect(why({ status: "500", reason: "HTTP_500" })).toBe("500 Internal Server Error");
    expect(why({ status: "499", outcome: "aborted" })).toBe("499 The caller left before the answer");
    expect(why({ "error.message": "x".repeat(900) })).toHaveLength(300);
  });

  test("is left out when all went well, and when the line itself says it", () => {
    expect(filled({ status: "200", outcome: "succeeded", reason: "CACHED" })).toEqual({ status: "200", outcome: "succeeded", reason: "CACHED" });
    expect(filled({}, "error")).toEqual({});
  });

  test("is told apart from the app's own words", () => {
    expect(ownWhy(filled({ why: "The cart is empty", "error.message": "EMPTY" }))).toBe("The cart is empty");
    expect(ownWhy(filled({ "error.message": "EMPTY" }))).toBe("");
  });
});

test("a step keeps its own message, and one that went well gets none", () => {
  const step = (row: object) => {
    const all = { StatusCode: "Error", StatusMessage: "", SpanAttributes: {}, EventsName: [], EventsAttributes: [], ...row };
    fillMessage(all);
    return all.StatusMessage;
  };
  expect(step({ EventsName: ["exception"], EventsAttributes: [{ "exception.type": "TypeError", "exception.message": "" }] })).toBe("TypeError");
  expect(step({ StatusMessage: "Too slow", SpanAttributes: { "error.type": "TIMEOUT" } })).toBe("Too slow");
  // Its status is a field of its own.
  expect(step({ SpanAttributes: { "error.type": "503" } })).toBe("");
  expect(step({ StatusCode: "Ok", SpanAttributes: { "error.type": "TIMEOUT" } })).toBe("");
});
