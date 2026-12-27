import { describe, expect, test } from "bun:test";
import { LOST, phaseOf, SLOW } from "@web/kit/answer.ts";
import { stepPath } from "@web/kit/step.ts";

const asked = { has: false, refused: false, down: false, waited: 0 };

describe("what a block says while it waits", () => {
  test("nothing special for two seconds, then that it is slow, then that nothing answers", () => {
    expect(phaseOf(asked)).toBe("loading");
    expect(phaseOf({ ...asked, waited: SLOW })).toBe("slow");
    expect(phaseOf({ ...asked, waited: LOST })).toBe("unreachable");
  });

  test("a refusal is not a breakdown", () => {
    expect(phaseOf({ ...asked, refused: true })).toBe("failed");
    expect(phaseOf({ ...asked, down: true })).toBe("unreachable");
  });

  test("data once shown stays shown, and says when it stopped moving", () => {
    const shown = { ...asked, has: true };
    expect(phaseOf({ ...shown, waited: SLOW })).toBe("ready");
    expect(phaseOf({ ...shown, waited: LOST })).toBe("stale");
    expect(phaseOf({ ...shown, down: true })).toBe("stale");
    expect(phaseOf({ ...shown, refused: true })).toBe("stale");
  });
});

describe("a stepped curve", () => {
  test("holds a value until the next one, from edge to edge", () => {
    expect(stepPath([5, 10], 100, 23, 10)).toEqual({ line: "M0 12H50V2H100", rest: "", area: "M0 23V12H50V2H100V23H0Z" });
  });

  test("at zero nothing happens: that part is a rule, not a curve", () => {
    expect(stepPath([0, 10, 0, 0], 100, 23, 10)).toEqual({ line: "M25 22V2H50V22", rest: "M0 22H25M50 22H75H100", area: "M0 23V22H25V2H50V22H75V22H100V23H0Z" });
  });

  test("keeps a hole a hole: no line, no ground", () => {
    expect(stepPath([10, null, 10], 90, 23, 10)).toEqual({ line: "M0 2H30M60 2H90", rest: "", area: "M0 23V2H30V23H0ZM60 23V2H90V23H60Z" });
  });

  test("a value over the top stays inside the box", () => expect(stepPath([40], 10, 23, 10).line).toBe("M0 2H10"));

  test("survives nothing at all", () => expect(stepPath([], 100, 22, 1)).toEqual({ line: "", rest: "", area: "" }));
});
