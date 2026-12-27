/** While one writes an app with Next.js, its own server knows which file the browser runs. */
import { afterEach, expect, spyOn, test } from "bun:test";
import { asWritten } from "../src/next/written.ts";

const asked = spyOn(globalThis, "fetch");
afterEach(() => void asked.mockReset());
const CHUNK = "http://localhost:3000/_next/static/chunks";
const stack = `TypeError: No sizes\n    at showSize (${CHUNK}/_0p99._.js:35:19)\n    at dispatch (${CHUNK}/react-dom.js:9:1)\n    at ${CHUNK}/_0p99._.js:40:2`;

test("a stack of the browser names the files that someone wrote, and those of the framework stay", async () => {
  process.env.__NEXT_DIST_DIR = "/shop/.next/dev";
  asked.mockResolvedValueOnce(Response.json([
    { status: "fulfilled", value: { originalStackFrame: { file: "app/basket.tsx", methodName: "showSize", line1: 13, column1: 33, ignored: false } } },
    { status: "fulfilled", value: { originalStackFrame: { file: "node_modules/react-dom/client.js", methodName: "dispatch", line1: 1, column1: 1, ignored: true } } },
    { status: "rejected", reason: "No map" },
  ]));
  expect(await asWritten(stack)).toBe(`TypeError: No sizes\n    at showSize (app/basket.tsx:13:33)\n    at dispatch (${CHUNK}/react-dom.js:9:1)\n    at ${CHUNK}/_0p99._.js:40:2`);
  const { frames } = JSON.parse(asked.mock.calls[0]![1]!.body as string) as { frames: { file: string; line1: number }[] };
  expect(frames.map(({ file, line1 }) => `${file}:${line1}`)).toEqual(["/_0p99._.js:35", "/react-dom.js:9", "/_0p99._.js:40"].map((each) => `file:///shop/.next/dev/static/chunks${each}`));
  delete process.env.__NEXT_DIST_DIR;
});
