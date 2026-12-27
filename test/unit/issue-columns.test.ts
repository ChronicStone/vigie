/** Which columns the Issues list keeps when it has less room, and how wide. */
import { describe, expect, test } from "bun:test";
import { columnsIn, EVERY, squeezed, type Column } from "../../web/src/issues/room.ts";

const NONE = EVERY.filter((one) => one !== "priority" && one !== "who");
const asked = { errors: 5, customers: 3 };
const seen = (have: readonly Column[], wide: number) => Object.keys(columnsIn(have, wide, asked)).join(" ");
const total = (have: readonly Column[], wide: number, held = asked) => Object.values(columnsIn(have, wide, held)).reduce((sum, one) => sum + one, 0);

describe("the columns of the Issues list", () => {
  test("beside its rail at 1440 nothing leaves", () => {
    expect(seen(NONE, 808)).toBe(NONE.join(" "));
    expect(seen(EVERY, 808)).toBe(EVERY.join(" "));
  });
  test("with less room the figures that say less leave first", () => {
    expect(seen(NONE, 560)).toBe("title trend n last");
    expect(seen(NONE, 500)).toBe("title n last");
  });
  test("on a phone how many is said over when, and the title has the room", () => expect(seen(EVERY, 375)).toBe("title last"));
  test("when always stays", () => {
    for (let wide = 340; wide <= 2000; wide += 10) for (const one of ["title", "last"]) expect(seen(EVERY, wide).split(" ")).toContain(one);
  });
  test("a figure is never cut", () => expect(columnsIn(NONE, 808, { ...asked, errors: 9 }).n).toBeGreaterThan(columnsIn(NONE, 808, asked).n!));
  test("whatever the width, all of it fits and a name has room for 20 letters", () => {
    for (let wide = 390; wide <= 2000; wide += 10) {
      expect(total(EVERY, wide)).toBeLessThanOrEqual(wide);
      expect(columnsIn(EVERY, wide, asked).title).toBeGreaterThanOrEqual(210);
    }
  });
});

test("the trend in half the bars says the same", () => {
  expect(squeezed([1, 2, 0, 0, 5, 1])).toEqual([3, 0, 6]);
  expect(squeezed([1, 2, 3])).toEqual([3, 3]);
});
