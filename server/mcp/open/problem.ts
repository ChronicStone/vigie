import { asNames } from "../../lib/as-name.ts";
import { environmentSaid } from "../place.ts";
import { issueOf, partsOf } from "../../state/grouping.ts";
import { type Answer, certain, count, firstSentence, unexplained } from "../../answers/answer.ts";
import { type Fields, shared } from "../../answers/shared.ts";
import { dt } from "../../api/http.ts";
import { workOf } from "../../api/issues.ts";
import { issueDetail } from "../../api/reliability.ts";
import { closest } from "../../contract/suggest.ts";
import { query } from "../../lib/clickhouse.ts";
import { codeOf } from "../../lib/source.ts";
import { filled } from "../envelope.ts";
import { ref } from "../ids.ts";
import { DAY, iso } from "../period.ts";
import { nameOf, occurrences, type Problem, problemsHere, stateOf, timesOf } from "../problems.ts";
import { refuse } from "../refuse.ts";
import { mayJudge } from "../rights.ts";
import { scopeIn } from "../search.ts";
import { type Call } from "../tool.ts";
import { people } from "../who.ts";
import { link, type Opened } from "./shape.ts";

const FIELDS = "ServiceVersion AS release, LogAttributes['workerId'] AS worker, AccountId AS account, ServiceName AS service, if(Kind = 'request', concat(Method, ' ', Route), '') AS route, TaskKind AS job";
const HERE = "Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3)";

/** What every occurrence has, that the same work does not have when it goes well. */
async function whatTheyShare({ fingerprint, seen }: Problem, call: Call): Promise<Answer | undefined> {
  const params = { env: call.environment, fps: partsOf(fingerprint), from: dt(Math.max(call.from, seen.first)), to: dt(Math.min(call.to, seen.last)) };
  const failed = await query<Fields>(`SELECT ${FIELDS} FROM logs WHERE ${HERE} AND Fingerprint IN {fps:Array(String)} ORDER BY Timestamp DESC LIMIT 2000`, { params });
  const work = [...new Set(failed.map(({ job, route }) => job || route))].filter(Boolean);
  if (work.length !== 1) return undefined;
  // While it was happening first: what went well then had the same release, the same provider and the same load.
  const during = await wellOf(work[0]!, params);
  return shared(failed, during.length >= 5 ? during : await wellOf(work[0]!, { ...params, from: dt(seen.first - DAY) }));
}
const wellOf = (work: string, params: Record<string, string | string[]>) =>
  query<Fields>(`SELECT ${FIELDS} FROM logs WHERE ${HERE} AND Fingerprint = '' AND Outcome != 'failed' AND Status < 500 AND Kind IN ('task', 'request') AND if(TaskKind != '', TaskKind, concat(Method, ' ', Route)) = {work:String} ORDER BY Timestamp DESC LIMIT 2000`, { params: { ...params, work } });

export async function openProblem(asked: string, call: Call): Promise<Opened> {
  const fingerprint = issueOf(asked);
  const all = await problemsHere(call);
  const problem = all.find((each) => each.fingerprint === fingerprint);
  if (!problem) {
    const near = closest(fingerprint, all.map((each) => each.fingerprint));
    return refuse(`There is no issue "${fingerprint}" in ${environmentSaid(call)}.`, near ? `Did you mean "issue:${near}"?` : "find issues lists them.");
  }
  const [detail, common, who] = await Promise.all([issueDetail({ ...scopeIn(call), fp: fingerprint }), whatTheyShare(problem, call), people(call)]);
  const cause = firstSentence(detail.why ?? "") || firstSentence(problem.message) || problem.name;
  const { seen, verdict } = problem;
  return {
    title: nameOf(problem),
    state: stateOf(problem),
    answers: [(detail.why ? certain : unexplained)(detail.why ? cause : `The app said: ${cause}`, seen.n ? `${timesOf(seen)} in this period.` : "Not seen in this period."), ...(common ? [common] : []), ...checked(detail.verification)],
    fix: detail.fix,
    when: { first: iso(problem.first_seen), last: iso(seen.last || problem.last_seen) },
    who: filled({ people: seen.people || undefined, accounts: detail.accounts.slice(0, 5).map(({ id, n }) => ({ ...who.account(id), times: n })) }),
    facts: filled({
      times: seen.n,
      where: workOf(problem.entry),
      service: problem.service,
      verdict: verdict && filled({ says: stateOf(problem), note: verdict.note, by: verdict.author_name, at: iso(verdict.at), until: verdict.until ? iso(verdict.until) : undefined }),
      ticket: problem.linear_url,
      code: detail.source ? `${detail.source.path}:${detail.source.line}` : codeOf(detail.stack || detail.latest?.stack),
      muted: detail.muteRule?.reason,
    }),
    connected: [link("last time", "trace", detail.latest?.traceId, detail.latest ? iso(detail.latest.t) : undefined), detail.latest?.taskId ? link("last job", "run", detail.latest.taskId) : undefined, problem.regressed_in ? link("came back in", "release", problem.regressed_in) : undefined],
    parts: {
      occurrences: () => occurrencesOf(fingerprint, call, who),
      stack: () => ({ data: detail.stack || detail.latest?.stack || "", nothing: detail.stack || detail.latest?.stack ? undefined : { because: "not collected", says: "The app recorded no stack for this issue." } }),
      activity: () => ({ data: detail.activity.map(({ at, actor, action, note }) => filled({ at: iso(at), by: actor, did: action, note })), nothing: detail.activity.length ? undefined : { because: "none", says: "Nobody did anything about it in Vigie yet." } }),
    },
    next: verdict || problem.status !== "open" || !mayJudge(call) ? undefined : `When you know what it is, judge issue:${fingerprint} so that nobody looks for it again.`,
  };
}

function checked(verification: Awaited<ReturnType<typeof issueDetail>>["verification"]): Answer[] {
  if (!verification) return [];
  const since = `since it was called fixed at ${iso(verification.since)}`;
  if (verification.state === "came-back") return [certain(`It came back ${count(verification.events, "time")} ${since}`, ...(verification.cameBackIn ? [`First in ${verification.cameBackIn}.`] : []))];
  if (verification.state === "fixed") return [certain(`It stayed away ${since}`, `${count(verification.shipped.length, "release")} went out in between: ${asNames(verification.shipped)}.`)];
  return [{ says: `Not seen ${since}, but nothing was released in between, so that proves nothing yet`, sure: "unexplained", proof: [] }];
}

async function occurrencesOf(fingerprint: string, call: Call, who: Awaited<ReturnType<typeof people>>) {
  const rows = await query<{ at: number; user: string; account: string; trace: string; log: string; span: string; total: number }>(
    `SELECT toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, UserId AS user, AccountId AS account, TraceId AS trace, EventId AS log, SpanId AS span, count() OVER () AS total FROM ${occurrences(call.environment)} WHERE Fingerprint = {fp:String} ORDER BY at DESC LIMIT ${call.limit}`,
    { params: { env: call.environment, from: dt(call.from), to: dt(call.to), fp: fingerprint } },
  );
  if (!rows.length) return { data: [], nothing: { because: "none" as const, says: "It did not happen in this period. since goes further back." } };
  return {
    data: rows.map((row) => filled({ ...(row.trace ? ref("trace", row.trace) : ref("log", row.log)), at: iso(row.at), person: who.person(row.user)?.name, account: who.account(row.account)?.name })),
    more: Math.max(0, (rows[0]?.total ?? 0) - rows.length),
  };
}
