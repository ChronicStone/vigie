import { type Answer, certain, count, lasting, unexplained } from "../../answers/answer.ts";
import { EXT_FAILED, provider, queryDetail, routeDetail, user } from "../../api/backend.ts";
import { dt, HttpError } from "../../api/http.ts";
import { workOf } from "../../api/issues.ts";
import { readTrace } from "../../api/traces.ts";
import { taskKind } from "../../api/tasks.ts";
import { query } from "../../lib/clickhouse.ts";
import { filled } from "../envelope.ts";
import { hostOf } from "../hosts.ts";
import { idFor, ref } from "../ids.ts";
import { DAY, iso } from "../period.ts";
import { refuse } from "../refuse.ts";
import { scopeIn } from "../search.ts";
import { shortSql, slowParts } from "../slow.ts";
import { storyOf } from "../trace-story.ts";
import { type Call, type Result } from "../tool.ts";
import { people } from "../who.ts";
import { link, type Opened } from "./shape.ts";

const percent = (part: number, all: number) => (all ? `${Math.round((part / all) * 1000) / 10}%` : "0%");
const missing = (what: string, fix: string) => (error: unknown) => (error instanceof HttpError && error.status === 404 ? refuse(what, fix) : Promise.reject(error as Error));
/** An operation the app named is said as it is; a path is said with its method, once. */
const callName = ({ method, path }: { method: string; path: string }) => (path.startsWith("/") ? `${method} ${path}` : path);
const LONGER = "since goes further back.";

export async function openRoute(id: string, call: Call): Promise<Opened> {
  const [method = "", ...rest] = id.split(" ");
  const route = rest.join(" ");
  if (!route) refuse(`"${id}" is not a route.`, 'Write it as "route:GET /orders".');
  const detail = await routeDetail({ ...scopeIn(call), method, route });
  const { stats, previous } = detail;
  if (!stats.count) return refuse(`Nobody called ${id} in this period.`, `find routes lists those that were called. ${LONGER}`);
  const slowest = detail.slowest[0];
  const [slow, story] = await Promise.all([slowParts({ route: { method, route } }, call), slowest?.traceId ? readTrace(slowest.traceId).then(({ spans, logs }) => storyOf(spans, logs, call.environment)) : undefined]);
  const example = story?.repeated && { ...story.repeated, proof: [...story.repeated.proof, `This is from its slowest request, trace:${slowest!.traceId}.`] };
  const reasons = detail.reasons.map(({ status, why, n }) => ({ says: why || `HTTP ${status}`, status, times: n }));
  const said = stats.errors ? certain(`${percent(stats.errors, stats.count)} of ${count(stats.count, "request")} fail${reasons[0] ? `, most with "${reasons[0].says}"` : ""}`) : certain(`${count(stats.count, "request")}, none failed`);
  return {
    title: id,
    state: stats.errors ? "failing" : "working",
    answers: [said, ...(example ? [example] : []), slow.answer],
    facts: filled({
      requests: stats.count, failed: stats.errors || undefined, refused: stats.warns || undefined, average: lasting(stats.avg), slowest5pc: lasting(stats.p95),
      before: previous.count ? { requests: previous.count, failed: previous.errors, average: lasting(previous.avg), slowest5pc: lasting(previous.p95) } : undefined,
      reasons: reasons.slice(0, 5),
      repeated: detail.repeated.slice(0, 3).map((each) => ({ ...ref("statement", each.hash), says: shortSql(each.statement), timesPerRequest: each.times })),
    }),
    connected: [link("a slow one", "trace", detail.slowest[0]?.traceId), link("a failed one", "trace", detail.failing[0]?.traceId), link("calls most", "provider", detail.calls[0]?.host, detail.calls[0]?.provider)],
    parts: { slow: () => ({ data: slow.rows }), recent: () => ({ data: detail.recent.map((each) => filled({ ...ref("request", each.traceId), at: iso(each.t), status: each.status, took: lasting(each.duration) })) }) },
  };
}

export async function openJob(kind: string, call: Call): Promise<Opened> {
  const detail = await taskKind({ ...scopeIn(call), kind });
  const { stats, codes, definition } = detail;
  if (!stats.runs && !definition) return refuse(`There is no job "${kind}" here in this period.`, `find runs lists what ran. ${LONGER}`);
  const slow = await slowParts({ job: kind }, call);
  const said = !stats.runs ? certain("It did not run in this period") : stats.failed ? certain(`${count(stats.failed, "try", "tries")} of ${stats.attempts} failed${codes[0] ? `, most with ${codes[0].why || codes[0].code}` : ""}`) : certain(`${count(stats.runs, "run")}, none failed`);
  return {
    title: kind,
    state: detail.state,
    answers: [said, slow.answer],
    when: { last: stats.last ? iso(stats.last) : undefined },
    facts: filled({ runs: stats.runs, tries: stats.attempts, failed: stats.failed || undefined, slowest5pc: stats.p95 ? lasting(stats.p95) : undefined, waitedBeforeStarting: stats.wait ? lasting(stats.wait) : undefined, reasons: codes.slice(0, 5).map((each) => filled({ says: each.why || each.code, code: each.code, times: each.n, last: iso(each.last), example: each.taskId && `run:${each.taskId}` })) }),
    connected: [link("a failed one", "run", codes[0]?.taskId)],
    parts: { slow: () => ({ data: slow.rows }), runs: () => ({ data: detail.runs.map((run) => filled({ ...ref("run", run.id), at: iso(run.last), says: run.key || run.kind, state: run.state, why: run.code, tries: run.attempts, worker: run.worker })) }) },
  };
}

/** Its last 24 hours against the 7 days before, and where its failures come from. */
export async function openProvider(name: string, call: Call): Promise<Opened> {
  const host = await hostOf(name, call);
  const [detail, [week], workers] = await Promise.all([
    provider({ ...scopeIn(call), host }),
    query<{ calls: number; failed: number; median: number; p95: number }>(`SELECT count() AS calls, countIf(${EXT_FAILED}) AS failed, ifNotFinite(quantile(0.5)(Duration), 0) / 1e6 AS median, ifNotFinite(quantileTDigest(0.95)(Duration), 0) / 1e6 AS p95 FROM spans WHERE Environment = {env:String} AND PeerHost = {host:String} AND DbStatement = '' AND Timestamp < toDateTime64({from:String}, 3) AND Timestamp >= toDateTime64({week:String}, 3)`, { params: { env: call.environment, host, from: dt(call.from), week: dt(call.from - 7 * DAY) } }),
    query<{ worker: string; calls: number; failed: number }>(`SELECT l.worker AS worker, count() AS calls, countIf(${EXT_FAILED}) AS failed FROM spans AS s INNER JOIN (SELECT TraceId, any(LogAttributes['workerId']) AS worker FROM logs WHERE Kind = 'task' AND Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) GROUP BY TraceId) AS l ON s.TraceId = l.TraceId WHERE s.Environment = {env:String} AND s.PeerHost = {host:String} AND s.DbStatement = '' AND s.Timestamp >= toDateTime64({from:String}, 3) AND s.Timestamp <= toDateTime64({to:String}, 3) AND worker != '' GROUP BY worker ORDER BY failed DESC`, { params: { env: call.environment, host, from: dt(call.from), to: dt(call.to) } }),
  ]);
  const { stats, failures } = detail;
  const title = detail.name || host;
  if (!stats.calls) return refuse(`Nobody called ${title} in this period.`, LONGER);
  const usual = week?.calls ? `Usually ${percent(week.failed, week.calls)} fail, over the 7 days before.` : "Vigie has no earlier calls to compare with.";
  const worst = failures[0];
  const said = stats.failed ? certain(`${percent(stats.failed, stats.calls)} of ${count(stats.calls, "call")} to ${title} failed${worst ? `, most with "${worst.message || (worst.status ? `HTTP ${worst.status}` : "no cause recorded")}"` : ""}`, usual) : certain(`${count(stats.calls, "call")} to ${title}, none failed`, usual);
  return {
    id: host,
    title,
    state: stats.failed ? "failing" : "working",
    answers: [said, ...oneWorker(workers, title)],
    when: { lastFailure: worst && iso(worst.last) },
    facts: filled({
      host, calls: stats.calls, failed: stats.failed || undefined, average: lasting(stats.avg), slowest5pc: lasting(stats.p95),
      before: week?.calls ? { calls: week.calls, failed: week.failed, slowest5pc: lasting(week.p95) } : undefined,
      failures: failures.slice(0, 5).map((each) => filled({ says: callName(each), why: each.message || (each.status ? `HTTP ${each.status}` : "No cause recorded"), times: each.n, last: iso(each.last) })),
      asks: detail.triggers.slice(0, 5).map(({ entry, calls, failed }) => filled({ says: workOf(entry), calls, failed: failed || undefined })),
    }),
    connected: [link("a failed one", detail.failedCalls[0]?.taskId ? "run" : "trace", detail.failedCalls[0]?.taskId || detail.failedCalls[0]?.traceId)],
    parts: { calls: () => ({ data: detail.calls.map((each) => filled({ ...ref("trace", each.traceId), at: iso(each.t), says: callName(each), status: each.status || undefined, state: each.failed ? "failed" : "done", took: lasting(each.duration), from: workOf(each.entry) })) }) },
  };
}

/** The provider answers one of our workers and not another: the trouble is on our side. */
function oneWorker(workers: readonly { worker: string; calls: number; failed: number }[], title: string): Answer[] {
  const broken = workers.filter(({ calls, failed }) => calls >= 5 && failed === calls);
  const fine = workers.filter(({ calls, failed }) => calls >= 5 && failed / calls < 0.1);
  if (broken.length !== 1 || !fine.length) return [];
  return [certain(`Every failure comes from ${broken[0]!.worker}. ${title} answers ${fine.length === 1 ? fine[0]!.worker : `the ${fine.length} others`}`, `${broken[0]!.worker}: ${broken[0]!.failed} of ${broken[0]!.calls} failed.`, ...fine.map(({ worker, calls, failed }) => `${worker}: ${failed} of ${calls} failed.`))];
}

export async function openStatement(hash: string, call: Call): Promise<Opened> {
  const detail = await queryDetail({ ...scopeIn(call), hash }).catch(missing(`The statement "${hash}" did not run in this period.`, `run_tool statements.list lists those that did. ${LONGER}`));
  const { stats, callers } = detail;
  const most = callers.toSorted((a, b) => b.most - a.most)[0];
  const repeated = most && most.calls / most.traces >= 10 ? [certain(`${workOf(most.entry)} asks for it one at a time, ${Math.round(most.calls / most.traces)} times each`, `Up to ${most.most} times in one.`)] : [];
  return {
    title: shortSql(stats.statement),
    answers: [...repeated, certain(`Ran ${count(stats.calls, "time")}, ${lasting(stats.avg)} on average and ${lasting(stats.total)} in all`)],
    facts: filled({ statement: stats.statement, failed: stats.errors || undefined, slowest5pc: lasting(stats.p95), asks: callers.slice(0, 5).map((each) => ({ says: workOf(each.entry), times: each.calls, took: lasting(each.total) })) }),
    connected: [link("the slowest one", "trace", detail.slowest[0]?.traceId, workOf(detail.slowest[0]?.entry ?? ""))],
    parts: { slowest: () => ({ data: detail.slowest.map((each) => ({ ...ref("trace", each.traceId), at: iso(each.t), says: workOf(each.entry), took: lasting(each.duration) })) }) },
  };
}

type Did = { at: number; trace: string; log: string; kind: string; says: string; status: number; ms: number; outcome: string; why: string; run: string; key: string; total: number };
/** What someone did, in order: their pages, their clicks and the jobs those started. */
async function activityOf(column: "UserId" | "AccountId", id: string, call: Call): Promise<Result> {
  const rows = await query<Did>(
    `SELECT toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, TraceId AS trace, EventId AS log, Kind AS kind, multiIf(Kind = 'request', concat(Method, ' ', if(LogAttributes['path'] != '', LogAttributes['path'], Route)), Kind = 'task', TaskKind, Operation != '', Operation, Body) AS says, Status AS status, DurationMs AS ms, Outcome AS outcome, if(LogAttributes['why'] != '', LogAttributes['why'], LogAttributes['error.message']) AS why, TaskId AS run, LogAttributes['task.key'] AS key, count() OVER () AS total
     FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND ${column} = {id:String} ORDER BY Timestamp DESC LIMIT ${call.limit}`,
    { params: { env: call.environment, from: dt(call.from), to: dt(call.to), id } },
  );
  if (!rows.length) return { data: [], nothing: { because: "none", says: "They did nothing in this period." } };
  return {
    data: rows.map((row) => filled({ id: row.run ? idFor("run", row.run) : row.trace ? idFor("trace", row.trace) : idFor("log", row.log), at: iso(row.at), says: [row.says, row.key].filter(Boolean).join(" "), status: row.status || undefined, state: row.outcome === "failed" ? "failed" : undefined, why: row.why, took: row.ms ? lasting(row.ms) : undefined })),
    more: Math.max(0, (rows[0]?.total ?? 0) - rows.length),
  };
}

export async function openPerson(id: string, call: Call): Promise<Opened> {
  const who = await people(call);
  const [detail, last] = await Promise.all([user({ ...scopeIn(call), id }).catch(missing(`Nobody with the id "${id}" did anything in this period.`, `find people searches names and ids. ${LONGER}`)), activityOf("UserId", id, { ...call, limit: 5 })]);
  const { stats } = detail;
  const failures = await query<{ says: string; n: number; trace: string }>(`SELECT if(Kind = 'request', concat(Method, ' ', Route), TaskKind) AS says, count() AS n, argMax(TraceId, Timestamp) AS trace FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND UserId = {id:String} AND (Status >= 500 OR Outcome = 'failed') GROUP BY says ORDER BY n DESC LIMIT 5`, { params: { env: call.environment, from: dt(call.from), to: dt(call.to), id } });
  const failed = failures.reduce((sum, { n }) => sum + n, 0);
  return {
    title: who.person(id)!.name,
    answers: [failed ? certain(`${count(failed, "thing")} failed for them${failures.length > 1 ? ", most in " : ", in "}${failures[0]!.says}`, `${count(stats.requests, "event")} in this period.`) : certain("Nothing failed for them", `${count(stats.requests, "event")} in this period.`)],
    who: filled({ account: who.account(stats.accountId), role: stats.role }),
    facts: { last: last.data },
    connected: failures.map(({ trace, says, n }) => link("failed for them", "trace", trace, `${says}, ${count(n, "time")}`)),
    parts: { activity: () => activityOf("UserId", id, call) },
  };
}

export async function openAccount(id: string, call: Call): Promise<Opened> {
  const who = await people(call);
  const params = { env: call.environment, from: dt(call.from), to: dt(call.to), id };
  const [stats] = await query<{ people: number; requests: number; failed: number; jobs: number; last: number }>("SELECT uniqExactIf(UserId, UserId != '') AS people, countIf(Kind = 'request') AS requests, countIf(Status >= 500 OR (Kind = 'task' AND Outcome = 'failed')) AS failed, uniqExactIf(TaskId, TaskId != '') AS jobs, toUnixTimestamp(max(Timestamp)) * 1000 AS last FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND AccountId = {id:String}", { params });
  if (!stats?.last) return refuse(`The account "${id}" did nothing in this period.`, LONGER);
  const active = await query<{ user: string; n: number }>("SELECT UserId AS user, count() AS n FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND AccountId = {id:String} AND UserId != '' GROUP BY user ORDER BY n DESC LIMIT 5", { params });
  return {
    title: who.account(id)!.name,
    answers: [stats.failed ? certain(`${count(stats.failed, "thing")} failed for them`) : certain("Nothing failed for them"), ...(stats.people ? [] : [unexplained("No person is recorded for what they did")])],
    when: { last: iso(stats.last) },
    who: { people: stats.people, mostActive: active.map(({ user: person, n }) => ({ ...who.person(person), events: n })) },
    facts: filled({ requests: stats.requests, jobs: stats.jobs || undefined }),
    parts: { activity: () => activityOf("AccountId", id, call) },
  };
}
