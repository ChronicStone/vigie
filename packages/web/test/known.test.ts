/** What may be said of an address: the words that the code of the app writes in one, and nothing that only looks harmless. */
import { afterEach, expect, test } from "bun:test";
import { cleaned, cleanedStack, shapeOf, words } from "../src/known.ts";
import { saidBy, wordsIn } from "../src/plugin/words.ts";

afterEach(() => words.clear());
const TOKENS = ["V1StGXR8_Z5jdHi6B-myT", "kYxQvBnMpLzRtWsDfGhJkLmN", "noor-haddad", "Noor%20Haddad", "7781", "lea@acme.example", "paris"];

test("a part of an address is said when the code writes it, whatever the others look like", () => {
  for (const word of ["orders", "lines", "à-propos"]) words.add(word);
  for (const token of TOKENS) expect(shapeOf(`/orders/${token}/lines`)).toBe("/orders/:id/lines");
  expect(shapeOf(`/${encodeURIComponent("à-propos")}/`)).toBe("/à-propos/");
  expect(shapeOf("/api/v2/%E0%A4%A/graphql")).toBe("/api/v2/:id/graphql");
});

test.each([
  ['fetch(`/api/orders/${id}/lines?of=${lea}`)', ["api", "orders", "lines"]],
  ['fetch("https://api.shop.example/billing/" + id + "/pdf")', ["billing", "pdf"]],
  ['fetch(`/a/${isOpen ? "/open/x" : `closed`}/b`)', ["open", "x", "a", "b"]],
  ['api.get("customers"); jsx(Route, { path: "teams/:team/people" }); { id: "cart", "data-testid": "pay" }', ["customers", "teams", "people", "cart", "pay"]],
  ['template(`<a href="/about"><img src=/logo.svg id=brand></a>`)', ["about", "logo.svg", "brand"]],
  ['import hero from "./img/hero.webp"; import("./secret/folder.js")', ["hero.webp"]],
  ['const rule = /["`]/; go("/after/it")', ["after", "it"]],
  ['// "/in/a/comment"\n/* "/another" */ const a = 4 / b / c;', []],
  ['say("either/or, said to people"); const name = "Noor Haddad"; const row = `/user-${id}`;', []],
  ['useAsyncData(`customer-${slug}`, load); useFetch("orders")', ["customer-", "orders"]],
])("%s", (code, found) => expect([...wordsIn(code)]).toEqual(found));

test("a file says its words at its end, and one without any stays as it is", async () => {
  await import(`data:text/javascript,${encodeURIComponent(saidBy(wordsIn('fetch("/api/orders")')))}`);
  expect([...words]).toEqual(["api", "orders"]);
  expect(saidBy([])).toBe("");
});

test("a message and a stack lose what was in their addresses, and keep where the code is", () => {
  words.add("orders");
  expect(cleaned("GET https://shop.example/orders/noor?email=lea@acme.example failed, see '/reset/abc'.")).toBe("GET https://shop.example/orders/:id failed, see '/:id/:id'.");
  expect(cleaned("No page for http://shop.example/orders#access_token=abc&id=9")).toBe("No page for http://shop.example/orders");
  expect(cleaned("No page for https://shop.example#eyJhbGciOiJIUzI1NiJ9")).toBe("No page for https://shop.example");
  expect(cleaned("Order #123 failed")).toBe("Order #123 failed");
  expect(cleaned("Remove lea@acme.example? 3/4 of <b>it</b>")).toBe("Remove :email 3/4 of <b>it</b>");
  const message = "No page for /reset/abc";
  const stack = `Error: ${message}
    at Price (https://shop.example/_next/static/chunks/app/(shop)/[id]/page-1a2b.js?v=3:1:234)
    at https://shop.example/reset/kYxQvBnM:12:5
    at pay@https://shop.example:8443/assets/index-BK3f.js:1:9
    at react@19.1.0/node_modules/react/index.js:1:1`;
  expect(cleanedStack(stack, message)).toBe(`Error: No page for /:id/:id
    at Price (https://shop.example/_next/static/chunks/app/(shop)/[id]/page-1a2b.js:1:234)
    at https://shop.example/:id/:id:12:5
    at pay@https://shop.example:8443/assets/index-BK3f.js:1:9
    at react@19.1.0/node_modules/react/index.js:1:1`);
});
