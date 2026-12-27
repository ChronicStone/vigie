import { expect, test } from "bun:test";
import { commitUrl, brokenOf, releasesFrom, unsureOf } from "../../server/api/releases.ts";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const heard = (version: string, first: number, last: number, service = "api") => ({ version, service, first, last });
const said = (version: string, at: number, made = {}) => ({ version, service: "api", at, by: "ci", made });

test("a release went out when it was first heard, and says who made it", () => {
  const all = releasesFrom([heard("a", 0, DAY), heard("b", DAY, 2 * DAY), heard("b", DAY + 5000, 2 * DAY, "worker")], [said("b", DAY - 60_000, { title: "Gift cards", author: "Ada" })]);
  expect(all).toEqual([expect.objectContaining({ version: "b", at: DAY, last: 2 * DAY, silent: false, services: ["api", "worker"], title: "Gift cards", by: "Ada" })]);
});

test("the version that ran before anyone listened has no date, unless it was declared", () => {
  expect(releasesFrom([heard("a", 0, DAY)], [])).toEqual([]);
  expect(releasesFrom([heard("a", 0, DAY)], [said("a", -DAY)])).toEqual([expect.objectContaining({ version: "a", at: -DAY, silent: false })]);
});

test("only a release declared since then can be silent: older logs are gone", () => {
  const all = releasesFrom([heard("a", 0, DAY)], [said("old", -9 * DAY), said("lost", DAY)]);
  expect(all.map(({ version, silent }) => [version, silent])).toEqual([["lost", true], ["old", false]]);
});

const side = (calls: number, failed = 0, p95 = 100, queries = 2) => ({ calls, failed, p95, queries });
const route = (before: ReturnType<typeof side>, after: ReturnType<typeof side>, kind: "route" | "provider" = "route") => ({ kind, name: "/checkout", method: "POST", before, after });

test("what fails since it is broken by it, and four bad calls in three hundred are luck", () => {
  expect(brokenOf([route(side(191, 1), side(170, 37))])).toEqual([expect.objectContaining({ failing: true, slower: false, queries: false })]);
  expect(brokenOf([route(side(250), side(294, 4))])).toEqual([]);
  expect(brokenOf([route(side(200, 20), side(200, 22))])).toEqual([]);
});

test("slower counts from what a person notices, more queries from ten a call", () => {
  expect(brokenOf([route(side(200, 0, 20), side(200, 0, 60))])).toEqual([]);
  expect(brokenOf([route(side(200, 0, 300), side(200, 0, 900))])).toEqual([expect.objectContaining({ slower: true })]);
  expect(brokenOf([route(side(200, 0, 100, 2), side(200, 0, 100, 45))])).toEqual([expect.objectContaining({ queries: true, slower: false })]);
});

test("a new route is judged on its failures alone, and a few calls say nothing", () => {
  expect(brokenOf([route(side(0), side(100, 12, 4000))])).toEqual([expect.objectContaining({ failing: true, slower: false })]);
  expect(brokenOf([route(side(200), side(5, 5))])).toEqual([]);
  // One of two failed before, four of 28 since: it broke nothing.
  expect(brokenOf([route(side(2, 1), side(28, 4))])).toEqual([]);
  expect(brokenOf([route(side(2), side(28, 4))])).toEqual([expect.objectContaining({ failing: true })]);
});

test("nothing broken is only said after half an hour, and of enough calls", () => {
  const now = 10 * HOUR;
  const at = (minutes: number) => ({ at: now - minutes * 60_000, last: now });
  const [calm, few] = [[route(side(200), side(200))], [route(side(200), side(5))]];
  expect(unsureOf(at(12), calm, [], now, now)).toEqual({ why: "early", minutes: 12, of: 30 });
  expect(unsureOf(at(12), few, [], now, now)).toEqual({ why: "early", minutes: 12, of: 30 });
  expect(unsureOf(at(12), calm, brokenOf([route(side(200), side(200, 90))]), now, now)).toBeNull();
  expect(unsureOf(at(31), calm, [], now, now)).toBeNull();
  expect(unsureOf(at(31), few, [], now, now)).toEqual({ why: "few" });
  // Another one followed twelve minutes later: no more will be known of it.
  expect(unsureOf(at(200), calm, [], now - 188 * 60_000, now)).toBeNull();
  expect(unsureOf(at(200), few, [], now - 188 * 60_000, now)).toEqual({ why: "few" });
  // Never heard, or its lines are no longer kept.
  expect(unsureOf({ at: 0, last: null }, [], [], HOUR, now)).toBeNull();
});

test("a commit opens where its build ran, or in the repository the project chose", () => {
  expect(commitUrl("9c1e", "https://github.com/lune/shop/actions/runs/42", "")).toBe("https://github.com/lune/shop/commit/9c1e");
  expect(commitUrl("9c1e", "https://git.lune.example/team/web/shop/-/pipelines/42", "")).toBe("https://git.lune.example/team/web/shop/-/commit/9c1e");
  expect(commitUrl("9c1e", "https://ci.lune.example/42", "https://github.com/lune/shop")).toBe("https://github.com/lune/shop/commit/9c1e");
  expect(commitUrl("9c1e", "https://ci.lune.example/42", "")).toBe("");
  expect(commitUrl("", "https://github.com/lune/shop/actions/runs/42", "")).toBe("");
});
