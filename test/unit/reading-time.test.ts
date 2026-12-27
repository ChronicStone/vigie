/** What a visitor may write in a line, an error or a browser's name is read in time that grows with its length alone. Vigie has one thread: a text that takes a minute stops everything for a minute. */
import { expect, test } from "bun:test";
import { bothWays, patternOf } from "../../server/api/log-pattern.ts";
import { browserOf } from "../../server/ingest/agent.ts";
import { ownFrames, stableFile, stem } from "../../server/lib/error-signature.ts";
import { maskingOf, redactText } from "../../server/lib/redact.ts";
import { fingerprintOf } from "../../server/state/issues.ts";

const long = (piece: string, size = 200_000) => `${piece.repeat(Math.ceil(size / piece.length))}\u0000`;
const line = (body: string) => patternOf({ body, template: "", kind: "", level: "info" });
const masking = maskingOf({ paths: ["/webhooks"] });

const READ: Record<string, () => unknown> = {
  "a frame of one long name": () => ownFrames(`E: x\n    at pay (/app/${long("_")})`),
  "a frame of many words and stars": () => ownFrames(`E: x\n${`${"async a*".repeat(26)} \n`.repeat(200)}`),
  "a frame that says `in` again and again": () => ownFrames(`E: x\n at ${long("( in ")}`),
  "an error of one long name": () => fingerprintOf("E", "x", `E: x\n    at ${long("_")}`, "PRD"),
  "an error whose message is a line of the stack": () => fingerprintOf("E", long("order_1"), `E: at ${long("order_1")}`, "PRD"),
  "a query with blank lines behind it": () => redactText(`select a from b ${long("\n")}`, masking),
  "paths that hold a secret, one after the other": () => redactText(long("/webhooks/a.", 1_000_000), masking),
  "a thousand lines of brackets": () => Array.from({ length: 1_000 }, () => line(`{}\n${long("{", 1_900)}`)),
  "a thousand lines of one word": () => Array.from({ length: 1_000 }, () => line(`${long("a", 1_900)}@`)),
  "a thousand messages of dots": () => Array.from({ length: 1_000 }, () => stem(`***${long("a.", 990)}`)),
  "a browser of many names": () => Array.from({ length: 100 }, () => browserOf(long("Chrome", 16_000))),
};
for (const [name, read] of Object.entries(READ))
  test(name, () => {
    const from = performance.now();
    read();
    // Most took from two seconds to many minutes. They now take some tens of milliseconds.
    expect(performance.now() - from).toBeLessThan(1_500);
  }, 60_000);

test("a stack of Firefox and Safari still says its functions", () => {
  const names = (stack: string) => ownFrames(stack).map(({ fn, file }) => `${fn} ${file}`);
  expect(names("pay@https://a.example/app/cart.js:12:9\nasync*open@https://a.example/app/shop.js:3:1\nget total@https://a.example/app/sum.js:3:1")).toEqual(["pay /app/cart.js", "open /app/shop.js", expect.stringMatching(/total \/app\/sum.js$/)]);
  expect(names("Write to a person@example.com:80")).toEqual([]);
  expect(stableFile("/app/dist/orders-a1b2c3d4.js:12:9")).toBe("/app/dist/orders-*.js");
});

test("a line has the same shape as the store gives it", () => {
  const pieces = ["{", "}", "{\"a\":1}", "\n", "\r", "a", ".", "-", "+", "@", "b.c", "lea@example.com", " ", "a@b", "\u2028"];
  let seed = 7;
  const next = (most: number) => (seed = (seed * 48271) % 2147483647) % most;
  for (let i = 0; i < 5_000; i++) {
    const text = Array.from({ length: next(12) }, () => pieces[next(pieces.length)]!).join("");
    for (const word of ["<json>", "<email>"]) {
      const [usual, atOnce] = bothWays(word, text);
      expect(atOnce, JSON.stringify(text)).toBe(usual!);
    }
  }
});
