import { expect, test } from "bun:test";
import { withLimit } from "../../web/src/logs/words.ts";

test("a figure that is pressed keeps only what is over it, in the place of an earlier limit", () => {
  expect(withLimit("kind:ssr.render", "firstByte", 412.6)).toBe("kind:ssr.render firstByte>413");
  expect(withLimit("kind:ssr.render firstByte>300 engine:old", "firstByte", 900)).toBe("kind:ssr.render engine:old firstByte>900");
  expect(withLimit("firstByteOut>3", "firstByte", 0.1234)).toBe("firstByteOut>3 firstByte>0.12");
});
