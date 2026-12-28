/** Which columns the Issues list keeps when it has less room. */
import { describe, expect, test } from "bun:test";
import { COLUMNS, SMALL } from "../../web/src/issues/rows.tsx";
import { fitting } from "../../web/src/kit/table.tsx";

const seen = (room: number) => fitting(COLUMNS, room).shown.map(({ id }) => id).join(" ");

describe("the columns of the Issues list", () => {
  test("beside the menu at 1440 nothing leaves, and with less room what one does first is the first that does", () => expect(seen(1206)).toBe("title priority customers fix trend n last act"));
  test("at 1100 px the way to act has gone and the month has not", () => expect(seen(1100)).not.toContain("act"));
  test("with less room the drawing leaves first, then who has it, then whom it hits", () => {
    expect(seen(860)).toBe("title priority customers fix n last");
    expect(seen(700)).toBe("title priority customers n last");
    expect(seen(540)).toBe("title priority n last");
  });
  test("how many and when always stay, and a name has room for 20 letters", () => {
    for (let room = 480; room <= 2000; room += 10) {
      const { shown, tight } = fitting(COLUMNS, room);
      expect(tight).toBe(false);
      for (const one of ["title", "n", "last"]) expect(shown.map(({ id }) => id)).toContain(one);
    }
  });
  test("on a phone a row is one piece, as wide as the list", () => expect(SMALL.map(({ id, meta }) => [id, meta?.width])).toEqual([["title", "minmax(0, 1fr)"]]));
});
