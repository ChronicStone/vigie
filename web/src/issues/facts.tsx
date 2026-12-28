import { shortRelease } from "../../../server/lib/short-release.ts";
import type { IssuePage } from "@server/api/issues.ts";
import { at, count, share as percent } from "@web/lib/say.ts";
import { Tag, type Figure } from "../kit/index.ts";
import { beganWith } from "./brief.ts";

/** Its facts. The usual share of this work that fails: before the period on screen, over the last thirty days. `seen` is not in what was shared before it was kept. */
export function factsOf(issue: Omit<IssuePage, "seen"> & Partial<Pick<IssuePage, "seen">>): Figure[] {
  const all = issue.releases.reduce((sum, release) => ({ runs: sum.runs + release.runs, errors: sum.errors + release.errors }), { runs: -issue.runs, errors: -issue.errors });
  const usual = all.runs > 50 ? Math.max(0, all.errors) / all.runs : null;
  const last = issue.latest[0]?.version;
  return [
    { id: "errors", label: "Errors", value: count(issue.errors) },
    { id: "customers", label: "Customers", value: count(issue.customersHit) },
    ...(issue.runs > 0 ? [{ id: "share", label: issue.kind === "queue" ? "Runs that fail" : "Requests that fail", value: percent(Math.min(1, issue.errors / issue.runs)), note: usual === null ? undefined : `usually ${percent(usual)}` }] : []),
    ...(issue.seen ? [{ id: "first", label: "First seen", value: at(issue.seen.first, "full") }, { id: "last", label: "Last seen", value: at(issue.seen.last, "full") }] : []),
    ...(last ? [{ id: "release", label: "Release", value: shortRelease(last) }] : []),
  ];
}

/** One word for where it stands. An open issue that is nothing special carries none. */
export function stateOf(issue: IssuePage) {
  if (issue.view === "fixed") return <Tag tone="quiet">{issue.proof?.state === "came-back" ? "Came back" : "Fixed"}</Tag>;
  if (issue.view === "expected") return <Tag tone="quiet">{`Expected: ${issue.expectedInCode ? "says your code" : (issue.muted?.reason || issue.verdict?.note || "for now")}`}</Tag>;
  if (issue.cameBackIn) return <Tag>{`Back in ${shortRelease(issue.cameBackIn)}`}</Tag>;
  const began = beganWith(issue);
  if (issue.state) return <Tag>{issue.state === "New" && began ? `New in ${shortRelease(began)}` : issue.state}</Tag>;
  return issue.verdict?.says === "watch" ? <Tag tone="quiet">Watched</Tag> : null;
}
