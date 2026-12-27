/** The runs of a job that keeps its id, and the tries of each. */
import { describe, expect, test } from "bun:test";
import { paceOf, roundsOf, type Tried } from "../../server/answers/rounds.ts";

const MINUTE = 60_000;
const tried = (n: number, minute: number, type: string, failed = type === "RETRY" || type === "DEAD"): Tried => ({ n, start: minute * MINUTE, ended: type ? minute * MINUTE + 1000 : 0, failed, type });
const sizes = (tries: readonly Tried[], acts: { at: number }[] = []) => roundsOf(tries, acts).map((round) => round.length);

describe("a run and the next one", () => {
  test("a schedule that wakes each minute under one id is as many runs", () => expect(sizes([tried(1, 0, "DONE"), tried(1, 1, "DONE"), tried(1, 2, "SKIP"), tried(1, 3, "")])).toEqual([1, 1, 1, 1]));
  test("tries that go on are one run", () => expect(sizes([tried(1, 0, "RETRY"), tried(2, 1, "RETRY"), tried(3, 2, "DONE"), tried(1, 5, "RETRY"), tried(2, 6, "DONE")])).toEqual([3, 2]));
  test("one that gave up, then the next", () => expect(sizes([tried(1, 0, "RETRY"), tried(2, 1, "DEAD"), tried(1, 2, "DONE")])).toEqual([2, 1]));
  test("a person who puts it back goes on with the same run", () => expect(sizes([tried(1, 0, "DEAD"), tried(1, 5, "DONE")], [{ at: 4 * MINUTE }])).toEqual([2]));
  test("a worker that lost it did not end it", () => expect(sizes([tried(1, 0, "LEASE_LOST", true), tried(1, 1, "DONE")])).toEqual([2]));
  test("an app that never says why a try failed may be trying again", () => expect(sizes([{ ...tried(1, 0, "x", true), type: "" }, { ...tried(1, 1, "x"), type: "" }])).toEqual([2]));
  test("put back, and nobody took it since: still the run before", () => {
    expect(sizes([tried(1, 0, "DONE"), tried(1, 5, "REQUEUED", true)])).toEqual([2]);
    expect(sizes([tried(1, 0, "DONE"), tried(1, 5, "REQUEUED", true), tried(1, 6, "DONE")])).toEqual([1, 2]);
  });
  test("nothing, and one", () => { expect(sizes([])).toEqual([]); expect(sizes([tried(1, 0, "")])).toEqual([1]); });
});

describe("how often it comes", () => {
  test("each minute, late once", () => expect(paceOf([0, 1, 2, 3, 6, 7, 8].map((at) => at * MINUTE))).toBe(MINUTE));
  test("no pace, or too few to say", () => { expect(paceOf([0, 1, 9, 11, 40].map((at) => at * MINUTE))).toBe(0); expect(paceOf([0, MINUTE])).toBe(0); });
});
