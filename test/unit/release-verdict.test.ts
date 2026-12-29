import { expect, test } from "bun:test";
import { inListOf } from "../../web/src/services/release.tsx";

test("in the list a release that broke something says so on its own row, in red only while it runs", () => {
  expect(inListOf({ now: true, broke: 3 })).toEqual({ tone: "bad", says: "Broke 3" });
  expect(inListOf({ now: false, broke: 1200 })).toEqual({ tone: "quiet", says: "Broke 1,200" });
  expect(inListOf({ now: true, broke: 0 })).toEqual({ tone: "good", says: "Live" });
  // Of an older one that broke nothing there is nothing to say.
  expect(inListOf({ now: false, broke: 0 })).toBeNull();
});
