import { expect, test } from "bun:test";
import { tellsWith, thenOf } from "../../web/src/triggers/words.ts";

const channels = ["shop-ops", "desk"];
test("whom a trigger tells: turning off the last one leaves nobody, not everyone", () => {
  expect(tellsWith(["desk"], "desk", false, channels)).toEqual([]);
  expect(tellsWith(null, "shop-ops", false, ["shop-ops"])).toEqual([]);
  // An agent, or a channel that is gone, was the only one.
  expect(tellsWith(["Fixer"], "Fixer", false, channels)).toEqual([]);
  expect(thenOf([])).toBe("Nobody");
});
test("whom a trigger tells: one off among everyone keeps the others, and an agent never stays beside a channel", () => {
  expect(tellsWith(null, "desk", false, channels)).toEqual(["shop-ops"]);
  expect(tellsWith(["desk"], "shop-ops", true, channels)).toEqual(["desk", "shop-ops"]);
  expect(tellsWith(["Fixer"], "desk", true, channels)).toEqual(["desk"]);
  expect([thenOf(null), thenOf(["desk", "shop-ops"])]).toEqual(["Everyone", "desk, shop-ops"]);
});
