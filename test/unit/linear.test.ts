import { expect, test } from "bun:test";
import { cleaned, cleanedStack, shapeOf } from "../../packages/web/src/known.ts";
import { putIn } from "../../packages/web/src/server/head.ts";
import { asWritten } from "../../packages/web/src/server/written.ts";
import { withoutSecrets } from "../../sdk/addresses.ts";
import { inOwnFiles } from "../../sdk/files.ts";
import { plain, readPrinted } from "../../sdk/printed.ts";
import { hideInText, maskLine } from "../../sdk/masks.ts";
import { withoutValues } from "../../sdk/queries.ts";
import { keyPattern, statementPattern } from "../../sdk/redis.ts";
import { whyOf, wordsOf } from "../../sdk/why.ts";

/** What the SDK reads of an app: a long text that someone sends to it must not stop it. Measured, 100 KB takes under 5 ms on a computer for work; a machine of CI took 36 ms for the slowest. */
const [MOST_MS, TIMES] = [60, 5];
const thrown = (message: string, stack = `Error: ${message}\n    at read (/app/read.js:1:2)`) => Object.assign(new Error(message), { stack });
const readers: Record<string, (text: string) => unknown> = {
  "the secrets of addresses": withoutSecrets,
  "the secrets of a text": hideInText,
  "the words of a line": (text) => maskLine({ message: text }),
  "the values of a query": withoutValues,
  "why it failed": (text) => whyOf(thrown(text)),
  "where it failed": (text) => whyOf(thrown("x", text)),
  "its words": (text) => wordsOf(thrown(text)),
  "a key of Redis": keyPattern,
  "a statement": statementPattern,
  "the files of a stack": inOwnFiles,
  "a line without colors": plain,
  "a printed line": (text) => readPrinted([{ text: JSON.stringify({ message: "m", card: "4242", tags: ["a"], stack: `Error: ${text}\n    at a` }), shown: text }], "message"),
  "an error of a page": cleaned,
  "a stack of a page": (text) => cleanedStack(text, "other"),
  "an address": shapeOf,
  "the head of a page": (text) => putIn(text, "<script></script>"),
  "the files of a server": asWritten,
};
/** The worst that a search of 5,000 pairs of parts found for one reader or another, before it was mended, and what looks like it. */
const parts = ["?a=", "&a_", "&token", "?a=\t", "?a=%40", "?a=b%", "@", "a@", "a@a1", "@a.", "%40", "\n", "\n    at ", "at ", "at (", " ", "a", "a-", "-", "_", "/", "é/", "%/", "1.", ".", ":1", "::", "#", "https://", "https://a", "https://a)", ":1:2", "),", "/.", "select ", "with ", "update ", "insert ", " - ", "'", "\\", "\"", "''", "card", "card:", "card=4", "[", "(", "key (", ")=(", 'value "', "Duplicate entry '", "\nparams: ", "\u001b[", "\u001b[1", "<meta ", "<meta charset", " charset", "<head ", "<link ", '<link nonce="', " nonce=", "/webhooks/"];
const heads = ["", "?a=", "Failed query: x\nparams: ", "select ", "at ", "https://a"];

function slowest(read: (text: string) => unknown, size: number, most: number) {
  const slow: string[] = [];
  for (const head of heads) {
    for (const part of parts) {
      const text = head + part.repeat(Math.ceil(size / part.length));
      let least = Infinity;
      for (let time = 0; time < TIMES && least > most; time++) {
        const from = performance.now();
        read(text);
        least = Math.min(least, performance.now() - from);
      }
      if (least > most) slow.push(`${JSON.stringify([head, part])}: ${Math.round(least)} ms`);
      if (slow.length > 2) return slow;
    }
  }
  return slow;
}

for (const [name, read] of Object.entries(readers)) {
  test(`${name}: a long text is read once, whatever is in it`, () => {
    // One that is read again from each of its parts shows at a tenth, without holding this test for minutes.
    expect(slowest(read, 10_000, MOST_MS / 4)).toEqual([]);
    expect(slowest(read, 100_000, MOST_MS)).toEqual([]);
  });
}
test("a text of 1 MB takes ten times one of 100 KB, not a hundred", () => {
  for (const [name, read] of Object.entries(readers)) for (const part of ["?a=", "a@a1", "\n", "a-", "é/", "#", "select ", "card:"]) {
    const from = performance.now();
    read(part.repeat(Math.ceil(1_000_000 / part.length)));
    expect([name, part, performance.now() - from < MOST_MS * 15]).toEqual([name, part, true]);
  }
});
