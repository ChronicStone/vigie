import { shortRelease } from "../../../server/lib/short-release.ts";
import type { IssuePage } from "@server/api/issues.ts";
import { count, share as percent } from "@web/lib/say.ts";
import { Tag, type Figure } from "../kit/index.ts";
import { beganWith } from "./brief.ts";

/** Its figures. The usual share of this work that fails: before the period on screen, over the last thirty days. */
export function figuresOf(issue: IssuePage): Figure[] {
  const { errors, customers, runs } = issue.series;
  const all = issue.releases.reduce((sum, release) => ({ runs: sum.runs + release.runs, errors: sum.errors + release.errors }), { runs: -issue.runs, errors: -issue.errors });
  const usual = all.runs > 50 ? Math.max(0, all.errors) / all.runs : null;
  const tone = issue.state ? "bad" : undefined;
  return [
    { id: "customers", label: "Customers", value: count(issue.customersHit), tone, trend: customers },
    { id: "errors", label: "Errors", value: count(issue.errors), tone, trend: errors },
    ...(issue.runs > 0 ? [{ id: "share", label: issue.kind === "queue" ? "Runs that fail" : "Requests that fail", value: percent(Math.min(1, issue.errors / issue.runs)), note: usual === null ? undefined : `usually ${percent(usual)}`, tone, trend: errors.map((n, i) => (runs[i] ? n / runs[i]! : 0)) } satisfies Figure] : []),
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
