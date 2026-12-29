import { expect, test } from "bun:test";
import { type Layout, orderOf, placedIn } from "../../web/src/definitions/order.ts";

const layout = (...blocks: Layout["blocks"]): Layout => ({ at: ["layouts", 0], blocks });
/** What a page of `steps` and `facts` shows, which knows how to draw `source` when it is asked. */
const shownOf = (own?: Layout, general?: Layout) => orderOf(["steps", "facts", ...placedIn(["source"], [own, general])], own, general).map((one) => ("built" in one ? one.built : "added"));

test("a block that a page only draws on demand is there where the project places it, and nowhere else", () => {
  expect(shownOf()).toEqual(["steps", "facts"]);
  expect(shownOf(layout({ built: "facts" }, { rest: [] }))).toEqual(["facts", "steps"]);
  expect(shownOf(layout({ built: "steps" }, { built: "source" }, { rest: [] }))).toEqual(["steps", "source", "facts"]);
  expect(shownOf(layout({ row: [{ built: "source" }, { built: "facts" }] }))).toEqual(["source", "facts"]);
  // Asked for every kind of thing, and by one of them for the rest.
  expect(shownOf(undefined, layout({ built: "source" }, { rest: [] }))).toEqual(["source", "steps", "facts"]);
  expect(shownOf(layout({ built: "facts" }, { rest: [] }), layout({ built: "source" }, { rest: [] }))).toEqual(["facts", "source", "steps"]);
  expect(shownOf(layout({ built: "facts" }), layout({ built: "source" }))).toEqual(["facts"]);
});
