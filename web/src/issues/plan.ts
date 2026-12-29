import type { QueryClient } from "@tanstack/react-query";
import type { IssuePage } from "@server/api/issues.ts";
import { issueListFn } from "@web/fns/issues.ts";
import { keyOf } from "@web/lib/api.ts";
import type { FigureToCome } from "../kit/index.ts";
import { causeOf, momentsOf, placeOf, releasesOf } from "./blocks.tsx";

/** What stands around an issue, for the next one that waits: which facts, how many lines of code, which lists. */
export type Plan = {
  cause: string[];
  place: { source: boolean; lines: number; frames: number };
  releases: { shares: boolean } | null;
  /** How many. */
  common: number;
  customers: boolean;
  proof: boolean;
  moments: number;
  /** Who is on it: the name of its block, and how many lines it has. */
  session: { title: string; lines: number } | null;
  tag: boolean;
  owner: boolean;
  figures: FigureToCome[];
};
export const FIRST: Plan = {
  cause: ["Why", "What to do"], place: { source: false, lines: 0, frames: 3 }, releases: { shares: true }, common: 2, customers: true, proof: false, moments: 3, session: null, tag: true, owner: false,
  figures: [{ id: "where", label: "Culprit", as: "operation" }, { id: "errors", label: "Errors" }, { id: "first", label: "First seen" }, { id: "last", label: "Last seen" }, { id: "release", label: "Release", as: "release" }, { id: "customers", label: "Customers hit", beside: true }],
};
/** What a list called it, when somebody comes from one: how many lines its name takes is known before its page answers. */
export const calledInList = (client: QueryClient, fp: string) =>
  client.getQueriesData<Awaited<ReturnType<typeof issueListFn>>>({ queryKey: [keyOf(issueListFn)] }).flatMap(([, list]) => list?.rows ?? []).find((row) => row.fp === fp)?.title;
export const planOf = (issue: IssuePage, page: Pick<Plan, "tag" | "figures" | "session">): Plan => ({
  cause: causeOf(issue).map(([name]) => name), place: placeOf(issue), releases: releasesOf(issue), common: issue.common.length, customers: issue.customers.length > 0, proof: issue.proof !== null, moments: momentsOf(issue), owner: Boolean(issue.assignee), ...page,
});
