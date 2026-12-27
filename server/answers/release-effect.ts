import { shortRelease } from "../lib/short-release.ts";
import { type Answer, certain, count, lasting, unexplained } from "./answer.ts";

/** Errors as a percentage of requests, times in ms, over the same length before and after. */
type Side = { errors: number; requests: number };
type ReleaseSides = {
  version: string;
  before: Side;
  after: Side;
  /** As `releaseVerdict` found it, each route compared with itself. */
  verdict: "unknown" | "regression" | "changed" | "clean";
  slower: readonly { route: string; before: number; after: number }[];
  /** Problems fixed before it that it brought back. */
  cameBack: number;
};

const share = (value: number) => `${value >= 10 ? Math.round(value) : Math.round(value * 100) / 100}%`;

/**
 * "3.4% of requests fail since 2.8.1, against 0.2% before". The rule is `releaseVerdict`: 20 requests on each side, then
 * errors up by half, a route slower by half, or a fixed issue that came back. Otherwise it changed nothing, or it is too
 * early to tell, which is never the same thing.
 */
export function releaseEffect({ version: release, before, after, verdict, slower, cameBack }: ReleaseSides): Answer {
  const version = shortRelease(release);
  const proof = [`${count(after.requests, "request")} after it, ${count(before.requests, "request")} before, over an hour each.`];
  const returned = `${count(cameBack, "fixed issue")} came back in ${version}`;
  const worst = slower.toSorted((a, b) => b.after - b.before - (a.after - a.before))[0];
  const slow = worst && `${worst.route} takes ${lasting(worst.after)} since ${version}, against ${lasting(worst.before)} before`;
  const failing = verdict === "regression" && (!worst || after.errors > before.errors * 1.5 + 0.5);
  if (failing) return certain(`${share(after.errors)} of requests fail since ${version}, against ${share(before.errors)} before`, ...proof, ...(slow ? [`${slow}.`] : []), ...(cameBack ? [`${returned}.`] : []));
  if (slow) return certain(slow, ...proof, "This is the slowest 5% of its requests.", ...(slower.length > 1 ? [`${count(slower.length - 1, "other route")} slowed down too.`] : []), ...(cameBack ? [`${returned}.`] : []));
  if (cameBack) return certain(returned, ...proof);
  if (verdict === "unknown") return unexplained(`Too few requests to compare ${version} with what ran before it`, ...proof);
  return certain(`${version} made nothing slower and broke nothing`, ...proof);
}
