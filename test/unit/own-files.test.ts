/** A server says the files that people wrote, with the source maps that its build left beside it. */
import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deepStacks, inOwnFiles, stacksInOwnFiles } from "../../sdk/files.ts";

const folder = realpathSync(mkdtempSync(join(tmpdir(), "vigie-server-")));
afterAll(() => rmSync(folder, { recursive: true }));
/** The second line of the build is the seventh of the source, from its fourth column. */
const map = (source: string) => JSON.stringify({ version: 3, names: [], sources: [source], mappings: ";AAMG" });
const built = (name: string, source: string | null) => {
  writeFileSync(join(folder, name), "x");
  if (source) writeFileSync(join(folder, `${name}.map`), map(source));
  return join(folder, name);
};

test("a frame of the build becomes one of the source, by a path and by an address", () => {
  const file = built("orders.js", "../src/orders.ts");
  const source = join(folder, "../src/orders.ts");
  expect(inOwnFiles(`Error: no\n    at total (${file}:2:1)\n    at async file://${file}:2:9`)).toBe(`Error: no\n    at total (${source}:7:4)\n    at async ${source}:7:4`);
});

test("webpack names a file from the folder it ran in", () => expect(inOwnFiles(`    at t (${built("main.js", "webpack://shop/./src/cart.ts")}:2:1)`)).toBe("    at t (src/cart.ts:7:4)"));

test("a file without a map, one that is broken, a library and what is no stack stay as they are", () => {
  const broken = built("broken.js", null);
  writeFileSync(`${broken}.map`, "{");
  for (const stack of [`    at a (${built("plain.js", null)}:2:1)`, `    at a (${broken}:2:1)`, "    at a (/app/node_modules/pg/index.js:2:1)", "    at node:internal/x:1:1", "nothing"]) expect(inOwnFiles(stack)).toBe(stack);
});

test("every stack of an event is read, and no other text", () => {
  const file = built("event.js", "/srv/src/event.ts");
  const stack = `    at a (${file}:2:1)`;
  expect(stacksInOwnFiles({ error: { stack, cause: { stack } }, "exception.stacktrace": stack, note: stack })).toEqual({ error: { stack: "    at a (/srv/src/event.ts:7:4)", cause: { stack: "    at a (/srv/src/event.ts:7:4)" } }, "exception.stacktrace": "    at a (/srv/src/event.ts:7:4)", note: stack });
});

test("the app is still in the stack behind a library that makes many calls, and an app that chose a depth keeps it", () => {
  const was = Error.stackTraceLimit;
  // As a client of a database runs a query, each function in the next.
  const inLibrary = (left: number): string => `${left ? inLibrary(left - 1) : new Error("no such column").stack}`;
  const ofTheApp = () => `${inLibrary(12)}`;
  try {
    Error.stackTraceLimit = 10;
    expect(ofTheApp()).not.toContain("ofTheApp");
    deepStacks();
    expect(ofTheApp()).toContain("ofTheApp");
    Error.stackTraceLimit = 4;
    deepStacks();
    expect(Error.stackTraceLimit).toBe(4);
  } finally {
    Error.stackTraceLimit = was;
  }
});
