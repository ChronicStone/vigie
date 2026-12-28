import { describe, expect, test } from "bun:test";
import { parseSearch } from "../../server/api/log-search.ts";
import { exactly, narrowed, saidOf, split, without } from "../../web/src/lib/query.ts";

/** What is pressed in a line must be what the server looks for, whatever an app put in its fields. */
describe("a value that is pressed", () => {
  test.each([
    ["user.id", "usr_1"], ["export.rows", "3118"], ["order.isGift", "true"], ["db.repeatedStatement", 'SELECT "amount" FROM "price" WHERE "id" = $1'], ["tags", '["a","b"]'], ["note", 'He said "no" twice'],
    ["path", "/v1/cart?a=b&c>=2"], ["prénom", "Zoé"], ["cart/lines", "3"], ["Total (net)", "12 €"], ["php", "App\\Models\\User"], ["star", "*"], ["url", "https://a.example/b:c"],
  ])("%s is found as it was recorded", (field, value) => {
    expect(parseSearch(exactly(field, value))).toEqual({ filters: [{ field, op: "is", values: [value] }], text: "" });
    expect(parseSearch(without("", field, value)).filters).toEqual([{ field, op: "not", values: [value] }]);
  });
  test("one with several lines, or very long, is known by how it begins", () => {
    expect(parseSearch(exactly("error.stack", "TypeError: gone\n    at a")).filters).toEqual([{ field: "error.stack", op: "starts", values: ["TypeError: gone"] }]);
    const [only] = parseSearch(exactly("body", "x".repeat(4000))).filters;
    expect([only!.op, only!.values[0]!.length]).toEqual(["starts", 300]);
    expect(parseSearch(without("", "body", "x".repeat(4000))).filters[0]!.op).toBe("not_contains");
  });
  test("two fields add up, another value of one takes its place, and the same one again leaves", () => {
    const one = narrowed("refused", "user.id", "u1");
    const two = narrowed(one, "export.rows", "3");
    expect(two).toBe("refused user.id:u1 export.rows:3");
    expect(narrowed(two, "user.id", "u2")).toBe("refused export.rows:3 user.id:u2");
    expect(narrowed(two, "user.id", "u1")).toBe("refused export.rows:3");
    expect(split(two)).toEqual({ filters: ["user.id:u1", "export.rows:3"], words: "refused" });
  });
});

test("a filter is read as its field and its value, without the quotes that search needs", () => {
  expect([exactly("route", "/v1/cart"), exactly("order.note", 'Sent "twice"'), "export.kind!=order-lines", "durationMs>300"].map(saidOf)).toEqual([
    { of: "route", value: "/v1/cart" }, { of: "order.note", value: 'Sent "twice"' }, { of: "export.kind !=", value: "order-lines" }, { of: "durationMs >", value: "300" },
  ]);
});
