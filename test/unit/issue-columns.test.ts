/** Which columns the Issues list keeps when it has less room, and how wide. */
import { describe, expect, test } from "bun:test";
import { columnsIn, EVERY, squeezed, type Column } from "../../web/src/issues/room.ts";

const NONE = EVERY.filter((one) => one !== "priority" && one !== "who");
const RANKED = EVERY.filter((one) => one !== "who");
/** Ten issues: one very long title, and the longest route. */
const asked = { titles: [457, 317, 275, 271, 270, 240, 239, 229, 198, 169], places: [199, 167, 150, 118, 117, 116, 108, 108, 94, 62], errors: 5, customers: 3 };
const seen = (have: readonly Column[], wide: number, more = {}) => Object.keys(columnsIn(have, wide, { ...asked, ...more })).join(" ");
const cut = (widths: readonly number[], room = 0) => widths.filter((one) => one > room).length;
const total = (have: readonly Column[], wide: number) => Object.values(columnsIn(have, wide, asked)).reduce((sum, one) => sum + one, 0);

describe("the columns of the Issues list", () => {
  test("at 1440 every place is whole and only the very long title is cut", () => {
    for (const have of [NONE, RANKED]) {
      const { title, where } = columnsIn(have, 808, asked);
      expect([cut(asked.places, where), cut(asked.titles, title)]).toEqual([0, 1]);
    }
  });
  test("with less room Where gives way until the fewest are cut, and a title keeps 270", () => {
    const { title, where } = columnsIn(NONE, 648, asked);
    expect(title).toBeGreaterThanOrEqual(270);
    expect(where).toBeLessThan(199);
    for (let other = 100; 648 - 220 - other >= 270; other++) expect(cut(asked.places, where) + cut(asked.titles, title)).toBeLessThanOrEqual(cut(asked.places, other) + cut(asked.titles, 648 - 220 - other));
  });
  test("then it goes, and the trend stays", () => {
    expect(seen(NONE, 568)).toBe("title trend n customers");
    for (let wide = 480; wide <= 2000; wide += 10) expect(seen(EVERY, wide)).toContain("trend");
  });
  test("a route without an end does not take the place of the titles", () => expect(columnsIn(NONE, 808, { ...asked, places: [900, 100] }).where).toBeLessThanOrEqual(210));
  test("a figure is never cut", () => expect(columnsIn(NONE, 808, { ...asked, errors: 9 }).n).toBeGreaterThan(columnsIn(NONE, 808, asked).n!));
  test("whatever the width, all of it fits and a name has room for 20 letters", () => {
    for (let wide = 350; wide <= 2000; wide += 10) {
      expect(total(EVERY, wide)).toBeLessThanOrEqual(wide);
      expect(columnsIn(EVERY, wide, asked).title).toBeGreaterThanOrEqual(210);
    }
  });
});


test("the trend in half the bars says the same", () => {
  expect(squeezed([1, 2, 0, 0, 5, 1])).toEqual([3, 0, 6]);
  expect(squeezed([1, 2, 3])).toEqual([3, 3]);
});
