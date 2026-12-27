import { shortRelease } from "../lib/short-release.ts";
import { count } from "../answers/answer.ts";
import { dt } from "../api/http.ts";
import { proofFor, titleOf, workOf } from "../api/issues.ts";
import { type IssueDb } from "../api/reliability.ts";
import { query } from "../lib/clickhouse.ts";
import { auditVigie } from "../state/audit.ts";
import { db } from "../state/db.ts";
import { changeFix, type GithubFix, type GithubProject } from "../state/github.ts";
import { issueOf, partsOf } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";

const MINUTE = 60_000;
/** Machines are replaced one after the other: for a while, the old code still runs beside the new one. */
const SETTLES = 10 * MINUTE;

export const issueNamed = (fp: string, environment: string) => readable().query<IssueDb, [string, string]>("SELECT * FROM issues WHERE fingerprint = ? AND environment = ?").get(issueOf(fp), environment);

/** The code before this release still runs into it. */
async function oldCodeStillFails(issue: IssueDb, version: string, now: number) {
  const [row] = await query<{ n: number }>("SELECT count() AS n FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Fingerprint IN {fps:Array(String)} AND ServiceVersion != {version:String}", { params: { env: issue.environment, from: dt(now - 3 * MINUTE), fps: partsOf(issue.fingerprint), version } });
  return Boolean(row?.n);
}

/** Its pull request says it fixes it, and is out: from now on, one more time is one too many. */
function resolve(issue: IssueDb, { number, version, released_at }: GithubFix, { repository, project_id }: GithubProject, now: number) {
  db.query("UPDATE issues SET status = 'resolved', regressed = 0, resolved_at = ? WHERE fingerprint = ?").run(released_at - 1, issue.fingerprint);
  db.query("INSERT INTO issue_activity (fingerprint, at, actor, action, note) VALUES (?, ?, 'Vigie', 'Resolved', ?)").run(issue.fingerprint, now, `${repository}#${number} says it fixes it, and is out with ${shortRelease(version)}.`);
  auditVigie("Resolved an issue", { target: { type: "issue", id: issue.fingerprint, name: issue.name }, permission: "issues:write", at: { project: project_id, environment: issue.environment }, reason: `${repository}#${number}`, changes: { status: { before: issue.status, after: "resolved" } } });
}

/** How one fix goes now. It says nothing until enough of the same work ran without the error, or until it came back. */
export async function lookAtFix(fix: GithubFix, project: GithubProject, environment: string, now: number) {
  const issue = issueNamed(fix.issue, environment);
  if (!issue || issue.status === "archived" || now < fix.released_at + SETTLES) return;
  const tell = (state: GithubFix["state"], says: string) => (fix.state !== state || (state === "came back" && fix.says === "")) && changeFix(fix, { state, says });
  const since = issue.resolved_at !== null && issue.resolved_at >= fix.released_at - 1 ? issue.resolved_at : null;
  if (issue.status === "open" && since !== null) return void tell("came back", `It came back in ${shortRelease(issue.regressed_in || "the same version")}`);
  if (issue.status === "open" && (await oldCodeStillFails(issue, fix.version, now))) return;
  const proof = await proofFor({ ...issue, resolved_at: since ?? fix.released_at - 1 }, workOf(issue.entry));
  if (proof.state === "came-back") return void tell("came back", `${count(proof.errors, "error")} in ${count(proof.runs, "run")} since ${shortRelease(proof.release ?? "it went out")}`);
  if (issue.status === "open") resolve(issue, fix, project, now);
  if (proof.state === "fixed") tell("holds", `0 errors in ${count(proof.runs, "run")} since ${shortRelease(proof.release!)}, ${proof.expected.toLocaleString("en-GB")} expected at the old rate`);
}

export const titleOfFix = (fix: GithubFix, environment: string) => {
  const issue = issueNamed(fix.issue, environment);
  return issue ? titleOf(issue) : fix.issue;
};
