import type { IssuePage } from "@server/api/issues.ts";
import type { FigureToCome } from "../kit/index.ts";
import { causeOf, momentsOf, placeOf, releasesOf } from "./blocks.tsx";

/** What stands around an issue, for the next one that waits: which facts, how many lines of code, which lists. */
export type Plan = {
  cause: string[];
  place: { source: boolean; lines: number; frames: boolean };
  releases: { shares: boolean } | null;
  common: boolean;
  customers: boolean;
  proof: boolean;
  moments: number;
  tag: boolean;
  owner: boolean;
  figures: FigureToCome[];
};
export const FIRST: Plan = {
  cause: ["Why", "What to do"], place: { source: false, lines: 6, frames: false }, releases: { shares: true }, common: true, customers: true, proof: false, moments: 3, tag: true, owner: false,
  figures: [{ id: "errors", label: "Errors" }, { id: "customers", label: "Customers" }, { id: "share", label: "Runs that fail", note: true }, { id: "first", label: "First seen" }, { id: "last", label: "Last seen" }, { id: "release", label: "Release" }],
};
export const planOf = (issue: IssuePage, page: Pick<Plan, "tag" | "figures">): Plan => ({
  cause: causeOf(issue).map(([name]) => name), place: placeOf(issue), releases: releasesOf(issue), common: issue.common.length > 0, customers: issue.customers.length > 0, proof: issue.proof !== null, moments: momentsOf(issue), owner: Boolean(issue.assignee), ...page,
});
