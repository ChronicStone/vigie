import { expect, test } from "bun:test";
import { providerSearch, releaseIn } from "../../web/src/services/search.ts";

test("the link to a release as 2.2 wrote it leads to that release, and the one to a marker to its marker", () => {
  expect(releaseIn("2026.12.29-1")).toBe("2026.12.29-1");
  expect(releaseIn("9f3c2ab17d5e4c0b8a6f1e2d3c4b5a6978877665")).toBe("9f3c2ab17d5e4c0b8a6f1e2d3c4b5a6978877665");
  expect(releaseIn(crypto.randomUUID())).toBeUndefined();
  expect(releaseIn(undefined)).toBeUndefined();
});

test("the link to the failed calls of a provider as 2.2 wrote it opens the failed calls", () => {
  // `about` is said to be gone: what is left out stays in the address, and would open them again.
  expect(providerSearch.parse({ about: "failed" })).toStrictEqual({ about: undefined, show: "failed" });
  // Its slowest calls are what opens by itself.
  expect(providerSearch.parse({ about: "p95" })).toEqual({ about: undefined, show: undefined });
  expect(providerSearch.parse({ about: "failed", show: "kinds", find: "pay" })).toEqual({ about: undefined, show: "kinds", find: "pay" });
});
