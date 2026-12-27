/** What a list keeps under a name. Everything here is invented. */
import { describe, expect, test } from "bun:test";
import { readKept, writeKept } from "../../web/src/shell/keep.ts";

describe("a search kept under a name", () => {
  test("comes back as it was, with only what the list knows", () => {
    const kept = writeKept({ q: "card refused", view: "fixed", at: undefined });
    expect(readKept(kept, ["q", "view"])).toEqual({ q: "card refused", view: "fixed" });
    expect(readKept(kept, ["q", "sort"])).toEqual({ q: "card refused", sort: undefined });
  });
  test("an empty search is nothing to keep", () => {
    expect(writeKept({ q: "", view: undefined })).toBe("");
    expect(writeKept({ q: "  " })).toBe("");
  });
  test("is the same one whatever the order it was written in", () => {
    expect(writeKept({ view: "fixed", q: "card" })).toBe(writeKept({ q: "card", view: "fixed" }));
  });
  test("one written in the code as plain words is what is typed, also when it reads as JSON", () => {
    for (const plain of ["route:/checkout took:>1s", "404", "null", '"card refused"', "[1]"]) expect(readKept(plain, ["q", "sort"])).toEqual({ q: plain, sort: undefined });
  });
  test("what is not text is left out", () => {
    expect(readKept('{"q":"card","view":3,"filters":[]}', ["q", "view"])).toEqual({ q: "card", view: undefined });
  });
});
