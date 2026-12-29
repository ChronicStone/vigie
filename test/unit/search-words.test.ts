import { describe, expect, test } from "bun:test";
import { parseSearch } from "../../server/api/log-search.ts";
import { exactly, narrowed, saidOf, split, without, wordsOf } from "../../web/src/lib/query.ts";

/** What is pressed in a line must be what the server looks for, whatever an app put in its fields. */
describe("a value that is pressed", () => {
  test.each([
    ["user.id", "usr_1"], ["export.rows", "3118"], ["order.isGift", "true"], ["db.repeatedStatement", 'SELECT "amount" FROM "price" WHERE "id" = $1'], ["tags", '["a","b"]'], ["note", 'He said "no" twice'],
    ["path", "/v1/cart?a=b&c>=2"], ["prénom", "Zoé"], ["cart/lines", "3"], ["Total (net)", "12 €"], ["php", "App\\Models\\User"], ["star", "*"], ["dir", "C:\\My Files\\"], ["share", "\\\\srv one\\\\"], ["cmd", 'say "a\\"" \\" now'], ["end", 'a "quote"'], ["one", "\\"], ["url", "https://a.example/b:c"],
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

describe("a value in quotes ends where it ends, whoever wrote it", () => {
  const status = { field: "status", op: "is" as const, values: ["500"] };
  test.each([
    // By hand, or kept since 2.2: the last backslash is a backslash, whatever comes after it.
    ["a path", String.raw`dir:"C:\My Files\" status:500`, [["dir", "C:\\My Files\\"]]],
    ["a path, then quotes", String.raw`dir:"C:\My Files\" to:"D:\b c" status:500`, [["dir", "C:\\My Files\\"], ["to", "D:\\b c"]]],
    ["two such paths", String.raw`dir:"C:\My Files\" to:"D:\b c\" status:500`, [["dir", "C:\\My Files\\"], ["to", "D:\\b c\\"]]],
    ["a quote inside", String.raw`note:"He said \"no\" twice" status:500`, [["note", 'He said "no" twice']]],
    ["a quote at the end", String.raw`note:"He said \"no\"" to:"a b" status:500`, [["note", 'He said "no"'], ["to", "a b"]]],
    ["a backslash inside", String.raw`php:"App\Models or App\\Views" status:500`, [["php", "App\\Models or App\\\\Views"]]],
    ["a backslash alone", String.raw`dir:\ status:500`, [["dir", "\\"]]],
    ["a backslash alone, in quotes", String.raw`dir:"\" status:500`, [["dir", "\\"]]],
    ["nothing in the quotes", `note:"" status:500`, [["note", ""]]],
    ["a field in quotes", `"cart/lines":"3 of 4" status:500`, [["cart/lines", "3 of 4"]]],
  ] as const)("%s", (_, text, before) => {
    const filters = [...before.map(([field, value]) => ({ field, op: "is" as const, values: [value] })), status];
    expect(parseSearch(text)).toEqual({ filters, text: "" });
    // The bar shows the same ones.
    expect(wordsOf(text).map(saidOf)).toEqual(filters.map(({ field, values: [value] }) => ({ of: field, value: value! })));
  });
  test("what is pressed after it is a filter of its own", () => {
    const text = [exactly("dir", "C:\\My Files\\"), exactly("note", ' led by "a space'), exactly("status", "500")].join(" ");
    expect(parseSearch(text).filters.map(({ field, values }) => [field, ...values])).toEqual([["dir", "C:\\My Files\\"], ["note", ' led by "a space'], ["status", "500"]]);
    expect(narrowed(text, "dir", "C:\\My Files\\")).toBe([exactly("note", ' led by "a space'), "status:500"].join(" "));
  });
  test("one that is still being typed is one word of the bar, and looks for its words", () => {
    expect(wordsOf('status:500 note:"He said no')).toEqual(["status:500", 'note:"He said no']);
    expect(parseSearch('status:500 note:"He said no')).toEqual({ filters: [status], text: "note: He said no" });
  });
  test("a long line of backslashes and quotes is read at once", () => {
    const began = performance.now();
    for (const text of ["\\".repeat(20_000), '\\"'.repeat(5_000), `${'\\"'.repeat(5_000)}x`, '"'.repeat(5_001)]) { parseSearch(`a:"${text}`); wordsOf(`a:"${text}`); }
    expect(performance.now() - began).toBeLessThan(1_000);
  });
});
