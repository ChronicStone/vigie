import { count, firstSentence } from "../answers/answer.ts";
import { type IssueDb } from "../api/reliability.ts";
import { workOf } from "../api/issues.ts";
import { dt } from "../api/http.ts";
import { query } from "../lib/clickhouse.ts";
import { issueSql, TIMES } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";
import { ref } from "./ids.ts";
import { DAY, iso, type Period } from "./period.ts";
import { type Call } from "./tool.ts";
import { SPOKEN, type Verdict, verdictsHere, worseThanUsual } from "./verdicts.ts";

export type Seen = { n: number; people: number; first: number; last: number };
export type Problem = IssueDb & {
  seen: Seen;
  verdict: Verdict | undefined;
  /** Someone already said what to do about it, and it is no worse since. */
  known: boolean;
};

const NEVER: Seen = { n: 0, people: 0, first: 0, last: 0 };
const TIME = "Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String}";
/** Where a problem was seen: events carry it, and so do the spans of apps that only send traces. */
export const occurrences = (env: string) => `(SELECT ${issueSql(env)} AS Fingerprint, Timestamp, UserId, AccountId, TraceId, EventId, '' AS SpanId FROM logs WHERE ${TIME} AND Fingerprint != '' UNION ALL SELECT ${issueSql(env, "SpanAttributes['vigie.fingerprint']")} AS Fingerprint, Timestamp, UserId, AccountId, TraceId, '' AS EventId, SpanId FROM spans WHERE ${TIME} AND StatusCode = 'Error' AND SpanAttributes['vigie.fingerprint'] != '')`;

/** How often each problem happened in a period. */
export async function seenIn({ from, to }: Period, environment: string): Promise<Map<string, Seen>> {
  const rows = await query<Seen & { fingerprint: string }>(
    `SELECT Fingerprint AS fingerprint, ${TIMES} AS n, uniqExactIf(UserId, UserId != '') AS people, toUnixTimestamp64Milli(toDateTime64(min(Timestamp), 3)) AS first, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS last FROM ${occurrences(environment)} GROUP BY fingerprint`,
    { params: { from: dt(from), to: dt(to), env: environment } },
  );
  return new Map(rows.map(({ fingerprint, ...seen }) => [fingerprint, seen]));
}

/** Every problem of this environment, with what happened to it in the period. */
export async function problemsHere(call: Call, period: Period = call): Promise<Problem[]> {
  const seen = await seenIn(period, call.environment);
  const verdicts = verdictsHere(call.environment, call.now);
  const days = Math.max((period.to - period.from) / DAY, 1 / 24);
  return readable()
    .query<IssueDb, [string]>("SELECT * FROM issues WHERE environment = ? ORDER BY last_seen DESC LIMIT 5000")
    .all(call.environment)
    .map((issue) => {
      const here = seen.get(issue.fingerprint) ?? NEVER;
      const said = verdicts.get(`issue:${issue.fingerprint}`);
      // It came back since it was called fixed, so that verdict is over.
      const verdict = said?.verdict === "fixed" && issue.status === "open" ? undefined : said;
      const settled = Boolean(verdict && verdict.verdict !== "fixed" && !(verdict.verdict === "expected" && worseThanUsual(verdict, here.n / days)));
      return { ...issue, seen: here, verdict, known: settled || (!verdict && Boolean(issue.muted_by)) };
    });
}

export const isNew = (problem: Problem, { from }: Period) => problem.status === "open" && !problem.regressed && problem.first_seen >= from;
export const cameBack = (problem: Problem, { from }: Period) => problem.status === "open" && Boolean(problem.regressed) && problem.last_seen >= from;

export const stateOf = (problem: Problem) =>
  problem.verdict ? SPOKEN[problem.verdict.verdict] : problem.muted_by ? "muted" : problem.status === "archived" ? "set aside" : problem.status === "resolved" ? "fixed" : problem.regressed ? `came back${problem.regressed_in ? ` in ${problem.regressed_in}` : ""}` : "open";

export const nameOf = ({ name, message }: Pick<IssueDb, "name" | "message">) => (message && message !== name ? `${name}: ${firstSentence(message)}` : name);

/** One line per problem, the same in every list. */
export const problemRow = (problem: Problem) => ({
  ...ref("issue", problem.fingerprint),
  at: iso(problem.seen.last || problem.last_seen),
  says: nameOf(problem),
  where: workOf(problem.entry),
  service: problem.service,
  state: stateOf(problem),
  times: problem.seen.n,
  ...(problem.seen.people && { people: problem.seen.people }),
  ...(problem.verdict && { note: `${problem.verdict.note} (${problem.verdict.author_name}, ${iso(problem.verdict.at)})` }),
});
export const timesOf = ({ n, people }: Seen) => `${count(n, "time")}${people ? `, ${count(people, "person", "people")} hit` : ""}`;
