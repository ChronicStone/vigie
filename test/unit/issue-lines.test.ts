import { describe, expect, test } from "bun:test";
import type { IssueMakeup } from "../../server/api/grouping.ts";
import { justBefore } from "../../server/api/issues.ts";
import { linesOf } from "../../web/src/issues/group.tsx";

const makeup = (over: Partial<IssueMakeup>): IssueMakeup => ({ fp: "a", says: [], total: 0, merged: [], split: [], ...over });
const said = (part: string, message: string, n: number, last = 10) => ({ part, says: message.replace(/\d+/g, "?"), message, n, last, release: "" });

describe("what an issue is made of", () => {
  test("its messages, and one line for each issue merged into it, the most frequent first", () => {
    const lines = linesOf(makeup({ says: [said("a", "Took 12 s\nat main", 4), said("b", "Refused 7", 5, 20), said("b", "Refused by the bank", 3, 30)], merged: [{ fp: "b", name: "Refused", message: "Refused 7", events: 8, by: "Ada", at: 1 }] }));
    expect(lines.map(({ says, n, last, part, message, by }) => [says, n, last, part, message, by])).toEqual([["Refused 7", 8, 30, "b", undefined, "Ada"], ["Took 12 s", 4, 10, "a", "Took 12 s\nat main", undefined]]);
  });

  test("one merged in that says nothing in this period keeps its line, or it could not be taken out", () => {
    expect(linesOf(makeup({ merged: [{ fp: "b", name: "TimeoutError", message: "", events: 8, by: "Ada", at: 1 }] }))).toMatchObject([{ says: "TimeoutError", n: 0, last: 0 }]);
  });
});

describe("what happened just before", () => {
  test("is the last eight, the oldest first, and nothing when it cannot be read", () => {
    const kept = Array.from({ length: 12 }, (_, i) => ({ at: i, says: `click ${i}` }));
    expect(justBefore(JSON.stringify(kept)).map(({ at }) => at)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
    for (const broken of [undefined, "", "{", '"text"', "{}"]) expect(justBefore(broken)).toEqual([]);
  });
});
