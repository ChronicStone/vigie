import { describe, expect, test } from "bun:test";
import { answerTo, match, PAGES, pastedId, rank, START, type Hit } from "@web/shell/hits.ts";

const hit = (label: string, group = "Orders"): Hit => ({ group, label, kind: "file", to: `/${label}` });
const names = (hits: Hit[], words: string) => rank(hits, words).map((found) => found.hit.label);

describe("what was typed", () => {
  test("a whole number comes before a longer one", () => {
    expect(names([hit("PC-77812"), hit("PC-37781"), hit("order_7781")], "7781")).toEqual(["order_7781", "PC-77812", "PC-37781"]);
  });

  test("the start of a name, then the start of a word, then the middle", () => {
    expect(names([hit("Bitmaps"), hit("Service map"), hit("Map")], "map")).toEqual(["Map", "Service map", "Bitmaps"]);
  });

  test("every word is needed, in any order", () => {
    expect(names([hit("POST /v1/orders"), hit("GET /v1/orders"), hit("POST /v1/carts")], "ord post")).toEqual(["POST /v1/orders"]);
    expect(match("POST /v1/orders", "ord post")?.at).toEqual([[0, 4], [9, 12]]);
  });

  test("signs are only signs", () => {
    expect(names([hit("GET /v1/orders/:id"), hit("a+b")], "+b")).toEqual(["a+b"]);
    expect(names([hit("GET /v1/orders/:id")], "(")).toEqual([]);
  });

  test("the group of the best one leads, and a group never takes the list", () => {
    const many = Array.from({ length: 20 }, (_, i) => hit(`x order ${i}`, "Runs"));
    const found = rank([...many, hit("order_1")], "order");
    expect(found[0]!.hit.group).toBe("Orders");
    expect(found.filter(({ hit: { group } }) => group === "Runs").length).toBe(6);
  });

  test("what the server is sure of stays, even when its name does not hold the words", () => {
    expect(rank([hit("receipts.email", "Runs")], "a1b2c3", () => true)).toHaveLength(1);
  });
});

describe("while the server is slow", () => {
  const trace = "4bf92f3577b34da6a3ce929d0e0e4736";
  /** What Enter opens, when the last answer was to other words. */
  const first = (words: string, last: Hit[], isLast: boolean) => { const { found, isSure } = answerTo(words, words, { data: last, isPlaceholderData: isLast }); return rank([...found, hit("Settings", "Pages")], words, (one) => isSure && found.includes(one))[0]?.hit.label; };
  test("the answer to the words before is not the answer to these", () => {
    // It was found by an id that its name does not say.
    expect(first("set", [hit("receipts.email", "Runs")], true)).toBe("Settings");
    expect(first("set", [hit("receipts.email", "Runs")], false)).toBe("receipts.email");
    // It holds these words too: it stays.
    expect(first("order_77", [hit("order_7781")], true)).toBe("order_7781");
  });
  test("a pasted id has only its own answer", () => {
    expect(answerTo(trace, trace, { data: [hit("GET /v1/orders")], isPlaceholderData: true })).toEqual({ found: [], isSure: false });
    expect(answerTo(trace, "orders", { data: [hit("GET /v1/orders")], isPlaceholderData: false })).toEqual({ found: [], isSure: false });
    expect(answerTo(trace, trace, { data: [hit("GET /v1/orders")], isPlaceholderData: false })).toMatchObject({ found: [{ label: "GET /v1/orders" }], isSure: true });
  });
});

describe("an id", () => {
  const trace = "4bf92f3577b34da6a3ce929d0e0e4736";
  test("bare, or inside a link", () => {
    expect(pastedId(` ${trace} `)).toBe(trace);
    expect(pastedId(`https://vigie.test/traces/${trace}?env=PRD`)).toBe(trace);
    expect(pastedId("orders")).toBe("");
  });
});

test("every page has one name per place, and the first list is the places alone", () => {
  const seen = PAGES.map(({ label, aside }) => `${aside ?? ""} ${label}`);
  expect(seen.length).toBe(new Set(seen).size);
  expect(START.map(({ label }) => label)).toContain("Logs");
});
