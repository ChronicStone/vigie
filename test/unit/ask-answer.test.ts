import { describe, expect, test } from "bun:test";
import { askedOf, pageOf, partsOf, type Said } from "../../web/src/ask/answer.ts";

const HERE = "https://vigie.example";

describe("an answer", () => {
  test("is read in parts", () => {
    expect(partsOf("**Parcels Labels** is stuck.\nSince 14:02.\n\n- `worker-2` stopped\n- see [the queue](/jobs/kinds/parcels.labels?env=PRD)\n\n```sql\nSELECT 1\n```", HERE)).toEqual([
      { kind: "text", said: [{ kind: "strong", text: "Parcels Labels" }, { kind: "text", text: " is stuck. Since 14:02." }] },
      { kind: "list", ordered: false, items: [[{ kind: "code", text: "worker-2" }, { kind: "text", text: " stopped" }], [{ kind: "text", text: "see " }, { kind: "link", text: "the queue", to: "/jobs/kinds/parcels.labels?env=PRD" }]] },
      { kind: "code", lang: "sql", text: "SELECT 1" },
    ]);
  });

  test("is shown while it is still being written", () => {
    expect(partsOf("Run this:\n```sql\nSELECT", HERE)).toEqual([{ kind: "text", said: [{ kind: "text", text: "Run this:" }] }, { kind: "code", lang: "sql", text: "SELECT" }]);
    expect(partsOf("the **unfin", HERE)).toEqual([{ kind: "text", said: [{ kind: "text", text: "the **unfin" }] }]);
    expect(partsOf("", HERE)).toEqual([]);
  });

  test("has its figures in rows, with a bar in a cell and a row that is still being written", () => {
    const text = (said: string): Said[] => [{ kind: "text", text: said }];
    expect(partsOf("| Route | p95 |\n|---|---:|\n| `GET /a` | 83 ms |\n| a \\| b | 2 |\n| GET /b", HERE)).toEqual([
      { kind: "table", heads: ["Route", "p95"], rows: [[[{ kind: "code", text: "GET /a" }], text("83 ms")], [text("a | b"), text("2")], [text("GET /b"), []]] },
    ]);
  });

  test("links only to pages of this Vigie", () => {
    expect(pageOf("https://vigie.example/issues/12", HERE)).toBe("/issues/12");
    for (const address of ["https://evil.example/?q=secret", "//evil.example", "javascript:alert(1)", "/api/auth/sign-out", "/..//api/auth/sign-out"]) expect(pageOf(address, HERE)).toBeNull();
    expect(pageOf("/..//evil.example/?q=secret", HERE)).toBe("/evil.example/?q=secret");
    expect(partsOf("[here](https://evil.example/x)", HERE)).toEqual([{ kind: "text", said: [{ kind: "text", text: "here (https://evil.example/x)" }] }]);
  });

  test("says what a tool was asked", () => {
    expect(askedOf('{"text":"checkout","limit":5}')).toBe("checkout");
    expect(askedOf('{"text":"chec')).toBe("");
  });
});
