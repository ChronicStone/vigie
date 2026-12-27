import { describe, expect, test } from "bun:test";
import { config } from "../../server/config.ts";
import { checkName, commentOf, fixedIn, fixText, forPublic, saidCheck, verdictOf, worseText } from "../../server/github/words.ts";

/** What Vigie writes on a pull request, from the page of a release. */
type Page = Parameters<typeof verdictOf>[0];
type Broke = Page["broke"][number];
const side = (over: Partial<Broke["after"]> = {}) => ({ calls: 200, failed: 0, p95: 80, queries: 1, ...over });
const broken = (over: Partial<Broke> = {}): Broke => ({ kind: "route", name: "/carts", method: "GET", label: "/carts", before: side(), after: side(), failing: false, slower: false, queries: false, issue: null, statement: null, parts: null, last: null, place: null, source: null, ...over }) as Broke;
const whole = { calls: 1000, failed: 0, p95: 80, queries: 1 };
const page = (broke: Broke[], over: Partial<Page> = {}): Page => ({ version: "8d1e07aa".padEnd(40, "0"), broke, brokeInAll: broke.length, news: [], before: whole, after: whole, ...over }) as Page;

describe("a release", () => {
  test("names each thing with the figure that moved, and what it was", () => {
    const { title, lines } = verdictOf(page([
      broken({ failing: true, after: side({ failed: 9 }), issue: { fp: "f1", title: "Card declined", stack: "", isNew: true } }),
      broken({ queries: true, before: side({ queries: 1.04 }), after: side({ queries: 44.2 }) }),
      broken({ slower: true, kind: "job", method: "", label: "receipts.print", after: side({ p95: 1840 }) }),
      broken({ failing: true, kind: "provider", method: "", label: "Parcelo", before: side({ calls: 0 }), after: side({ failed: 50 }) }),
    ]));
    expect(title).toBe("8d1e07a made 4 things worse");
    expect(lines).toEqual([
      `- \`GET /carts\` fails 4.5% of the time, was 0%: [\`Card declined\`](${config.publicUrl}/issues/f1), new`,
      "- `GET /carts` asks the database 44 times a call, was 1",
      "- `receipts.print` takes 1.8 s, was 80 ms (slowest 5%)",
      "- `Parcelo` fails 25% of the time, new with it",
    ]);
  });

  test("says how many more there are than it shows", () => {
    const { lines } = verdictOf(page(Array.from({ length: 12 }, () => broken({ slower: true })), { brokeInAll: 31 }));
    expect(lines).toHaveLength(6);
    expect(lines.at(-1)).toBe("- and 26 more");
  });

  test("is never called fine when too little ran to compare", () => {
    const quiet = verdictOf(page([], { before: null }));
    expect(quiet).toMatchObject({ state: "unknown", title: "Too few requests to compare" });
    expect(saidCheck("Vigie", quiet, "v1", [], true).conclusion).toBe("neutral");
    expect(saidCheck("Vigie", verdictOf(page([])), "v1", [], true).conclusion).toBe("success");
  });

  test("shows the line that fails, whatever the code holds", () => {
    const lines = ["const a = 1;", "// ```` four", "await pay(card);", "}", ""].map((text, i) => ({ n: 40 + i, text }));
    const { code } = verdictOf(page([broken({ failing: true, after: side({ failed: 9 }), source: { path: "apps/api/pay.ts", line: 42, version: "v", url: "", lines } })]));
    expect(code).toStartWith("`apps/api/pay.ts:42`\n`````ts\nconst a = 1;");
    expect(code).toEndWith("\n`````");
  });

  test("lets nothing in a message act on GitHub", () => {
    const evil = "`]( @everyone ![x](https://evil.example/a.png)\n\n# <script>alert(1)</script> closes #1";
    const [line] = verdictOf(page([broken({ failing: true, after: side({ failed: 9 }), issue: { fp: "f1", title: evil, stack: "", isNew: false } })])).lines;
    // One line, all of the message inside one pair of backticks.
    expect(line!.split("\n")).toHaveLength(1);
    expect(line!.split("`")).toHaveLength(5);
    expect(line!.split("`")[3]).toContain("@everyone");
  });

  test("on a public repository keeps what failed to itself", () => {
    const full = verdictOf(page([broken({ failing: true, after: side({ failed: 9 }) })]));
    expect(worseText(forPublic(full), "8d1e07a", [])).toBe(`**8d1e07a made 1 thing worse**\n\n[Open the release in Vigie](${config.publicUrl}/services/releases/8d1e07a)`);
    expect(fixText({ issue: "f1", title: "Card declined", state: "holds", says: "0 errors in 90 runs" }, true)).toBe(`**The fix holds.** [Open the issue in Vigie](${config.publicUrl}/issues/f1)`);
  });

  test("says which service it is, only when others run something else", () => {
    expect(checkName(["api", "worker"], ["worker"])).toBe("Vigie");
    expect(checkName(["api"], ["api", "worker"])).toBe("Vigie: api");
    expect(checkName(["a", "b", "c", "d"], ["e"])).toBe("Vigie: a, b, c and 1 more");
  });
});

test("a comment with nothing to say is not a comment", () => {
  expect(commentOf(["", ""])).toBe("");
});

describe("a pull request that fixes an issue", () => {
  const at = `${config.publicUrl}/issues/`;
  const found = (body: string | null, title = "Hold stock") => fixedIn({ title, body });
  test("says so with its address", () => {
    expect(found(`Fixes ${at}f1.\ncloses: ${at}f2\nResolved [Stock goes below zero](${at}f3) and FIX <${at}f1>`)).toEqual(["f1", "f2", "f3"]);
    expect(found(null, `Fix ${at}f9`)).toEqual(["f9"]);
  });
  test("is not one that only speaks of it, or names another Vigie", () => {
    expect(found(`See ${at}f1. Prefixes ${at}f2`)).toEqual([]);
    expect(found("Fixes https://other.example/issues/f1, fixes #12")).toEqual([]);
    expect(found(null)).toEqual([]);
  });
  test("cannot make the server work long", () => {
    const began = performance.now();
    found("fixes [".repeat(50_000));
    found(`${"fix ".repeat(20_000)}[${"a".repeat(80_000)}`);
    expect(performance.now() - began).toBeLessThan(500);
  });
});
