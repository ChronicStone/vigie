/** What the logs of an app carry, written as types: names and kinds, never a value, and the same file from the same logs. */
import { describe, expect, test } from "bun:test";
import { both, missing, shapeIn, shapeOf, typesOf } from "../../server/definitions/log-types.ts";

const of = (...logs: Record<string, string>[]) => shapeOf(logs.map((attrs) => ({ attrs })));
const paid = { "payment.provider": "stripe", "payment.amount": "84.5", "payment.refund.id": "re_1", cart: "12", "vigie.counted": "true" };
const FILE = `// Written by \`vigie types\` from what your app sent in the last 7 days, for defineLogRenderer. Commit it, and do not edit it:
// what your app does not send yet goes in \`interface LogFields\`, which is yours.
import "@vigiejs/sdk";

declare module "@vigiejs/sdk" {
  interface SeenLogFields {
    cart: number;
    import: {
      ok: boolean;
      rejected: {
        line: number;
        reason: string;
      }[];
      tags: string[];
    };
    payment: {
      amount: number;
      provider: string;
      refund: {
        id: string;
      };
    };
    "x-parcel": {
      "stripe-signature": string;
    };
  }
}
`;
const logs = [paid, { "import.ok": "true", "import.tags": '["a","b"]', "import.rejected": '[{"line":3,"reason":"No price"},{"line":4}]', "x-parcel.stripe-signature": "s" }];

describe("what logs carry, as types", () => {
  test("names and kinds, sorted, and nothing of what they held", () => {
    expect(typesOf(of(...logs))).toBe(FILE);
    // In another order, from one that says less, the file is the same.
    expect(typesOf(of(...logs.toReversed(), { "payment.provider": "stripe" }))).toBe(FILE);
    for (const value of ["\"stripe\"", "84.5", "re_1", "No price"]) expect(FILE).not.toContain(value);
  });
  test("a number sent as a text is a text, and one that is sometimes a text is both", () => {
    expect(shapeOf([{ attrs: { code: "42" }, kinds: { code: "text" } }])).toEqual({ code: "string" });
    expect(of({ code: "42" }, { code: "none" }, { code: "true" })).toEqual({ code: "boolean | number | string" });
    expect(shapeOf([{ attrs: {}, kinds: { code: "null" } }])).toEqual({});
  });
  test("a name that is a value is no name: ids, addresses, and a map with too many", () => {
    expect(of({ "stock.lamp-1000.left": "3", "stock.lamp-1037.left": "0", "stock.lamp-3.left": "0" })).toEqual({ stock: { "[id]": { left: "number" } } });
    expect(of({ "by.0b9c2d4e-1f0a-4c3b-9d2e-7a6b5c4d3e2f": "1", "by.ada@shop.example": "2" })).toEqual({ by: { "[id]": "number" } });
    expect(of({ "by.ada@shop.example": "1", "by.total": "2" })).toEqual({ by: { total: "number", "[id]": "unknown" } });
    // Beside names, any other one is open.
    expect(of({ "by.total": "3", "by.usr_4812": "1" })).toEqual({ by: { total: "number", "[id]": "unknown" } });
    expect(of(Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`countries.${String.fromCharCode(65 + (i % 26), 65 + Math.floor(i / 26))}`, "1"])))).toEqual({ countries: { "[id]": "number" } });
    expect(of({ usr_48121: "x", sha256: "x", address1: "x", p95: "1", http2: "true", iso8601: "x" })).toEqual({ address1: "string", http2: "boolean", iso8601: "string", p95: "number", sha256: "string" });
    expect(of({ "seen.by": '{"a":1}', list: '[{"usr_1001":{"n":1},"usr_1002":{"n":2}}]', empty: "[]" })).toEqual({ empty: ["unknown"], list: [{ "[id]": { n: "number" } }], seen: { by: "unknown" } });
  });
  test("a value that is sometimes a group is written by what is under it", () => expect(of({ cart: "7" }, { "cart.items": "2" }, { cart: "8" })).toEqual({ cart: { items: "number" } }));
  test("the file is read back, however an editor laid it out", () => {
    const shape = of(...logs, { "stock.lamp-1000.left": "3" }, { code: "42" }, { code: "x" }, { mixed: '[1,"a"]' });
    expect(shapeIn(typesOf(shape))).toEqual(shape);
    expect(shapeIn(typesOf(shape).replaceAll("\n", " ").replaceAll(";", ",").replace(/\/\/.*?declare/, "declare").replace(/(?<=string|number),(?= *})/g, ""))).toEqual(shape);
    expect(shapeIn("export {};")).toBeUndefined();
  });
  test("what a file does not say yet is told by its path, and what is gone is not", () => {
    const was = shapeIn(FILE)!;
    expect(missing(of(...logs, { "payment.refund.by": "ada" }, { note: "x" }, { cart: "a text" }), was)).toEqual(["cart", "note", "payment.refund.by"]);
    expect(missing(of(paid), was)).toEqual([]);
    expect(both(was, of({ note: "x" }))).toEqual({ ...was, note: "string" });
  });
});
