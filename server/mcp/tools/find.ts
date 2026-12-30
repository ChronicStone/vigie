import { IS_LINE } from "../../lib/counted.ts";
import { asNames } from "../../lib/as-name.ts";
import { z } from "zod";
import { count, lasting } from "../../answers/answer.ts";
import { EXT_FAILED, EXT_METHOD, EXT_OP, requests } from "../../api/backend.ts";
import { scopeOf, scopeParams, where } from "../../api/http.ts";
import { readerOf } from "../../api/logs.ts";
import { processDetail, processSummaries } from "../../api/processes.ts";
import { releases } from "../../api/reliability.ts";
import { standing, type Stand, toldAs } from "../../api/standing.ts";
import { traceList } from "../../api/traces.ts";
import { closest, suggest } from "../../contract/suggest.ts";
import { followed } from "../../definitions/followed.ts";
import { query } from "../../lib/clickhouse.ts";
import { releaseEffect } from "../../answers/release-effect.ts";
import { alertsHere, ALERTS_ELSEWHERE } from "../alerts-here.ts";
import { filled } from "../envelope.ts";
import { nothing, type Source } from "../heard.ts";
import { hostOf } from "../hosts.ts";
import { ref } from "../ids.ts";
import { isLiveRoute, LEFT_OUT, LIVE_LOG, LIVE_ROUTE, MOST_LIVE } from "../../lib/live.ts";
import { visitFlows } from "../../api/visits.ts";
import { processesNow } from "../processes-now.ts";
import { DAY, iso } from "../period.ts";
import { problemRow, problemsHere } from "../problems.ts";
import { refuse } from "../refuse.ts";
import { notSeen } from "../releases.ts";
import { checkFields, HOW, scopeIn, type Search, searchOf, searchSql, spoken, wrongValue } from "../search.ts";
import { type Call, type Result, tool } from "../tool.ts";
import { providerName } from "../trace-story.ts";
import { people as peopleFor } from "../who.ts";

/** One that waits behind a switch is not one that is late. */
const stateIn = (stand: Stand | undefined) => (stand?.heldBy ? `waiting, ${stand.heldBy} is off` : stand && toldAs(stand.state));

const WHAT = ["issues", "requests", "runs", "traces", "logs", "calls", "people", "accounts", "releases", "flows", "routes", "alerts"] as const;
type What = (typeof WHAT)[number];
const SORTS = ["newest", "slowest", "most"] as const;
type Sort = (typeof SORTS)[number];
type Asked = { query: string; search: Search; sort: Sort | undefined };

export const findTool = tool({
  name: "find",
  about: `Lists of anything. what is one of ${WHAT.join(", ")} (runs are job runs, calls go to outside services). query is ${HOW} sort is newest, slowest or most. Each row has an id for open.`,
  input: z.strictObject({
    what: z.enum(WHAT),
    query: z.string().optional().describe(HOW),
    sort: z.enum(SORTS).optional(),
  }),
  async run({ what, query: asked = "", sort }, call) {
    const search = searchOf(asked);
    const result = await FINDERS[what]({ query: asked.trim(), search, sort }, call);
    const said = [asked.trim() && spoken(search), sort && `sorted by ${sort}`].filter(Boolean).join(", ");
    return { understood: said || undefined, ...result };
  },
});

/** Rows from a query that also counted all of them. */
type Counted<T> = T & { total: number };
const more = (rows: { total?: number }[]) => Math.max(0, (rows[0]?.total ?? 0) - rows.length);

async function empty(source: Source, what: string, { search, query: asked }: Asked, call: Call): Promise<Pick<Result, "nothing" | "data">> {
  const wrong = await wrongValue(search, call);
  if (wrong) return { data: [], nothing: { because: "none", says: wrong } };
  return { data: [], nothing: await nothing(source, call, asked ? `${what} that match` : what) };
}

/** Lists Vigie already holds in memory are filtered by their words alone. */
const onlyWords = ({ search }: Asked, what: string, by = "words only") => {
  if (search.filters.length) refuse(`${what} are found by ${by}, not by ${search.filters[0]!.field}.`);
  return (text: string) => search.words.every((word) => text.toLowerCase().includes(word.toLowerCase()));
};

const FINDERS: Record<What, (asked: Asked, call: Call) => Promise<Result>> = {
  async issues(asked, call) {
    const state = asked.search.filters.find(({ field }) => field === "state")?.values[0];
    const states = ["open", "new", "known", "fixed", "all"];
    if (state && !states.includes(state)) refuse(`There is no state "${state}" for an issue.`, suggest(state, states));
    const named = asked.search.words.length > 0;
    const service = asked.search.filters.find(({ field, op }) => field === "service" && op === "is")?.values;
    const matches = onlyWords({ ...asked, search: { ...asked.search, filters: asked.search.filters.filter(({ field, op }) => field !== "state" && !(field === "service" && op === "is")) } }, "Issues", "words, state and service");
    const all = await problemsHere(call);
    const there = all.filter((problem) => (!service || service.includes(problem.service)) && matches(`${problem.fingerprint} ${problem.name} ${problem.message} ${problem.entry} ${problem.service}`));
    const kept = there.filter((problem) => {
      // Whoever looks for one by its name wants to find it, whatever was said of it. Each row has its state.
      if (state === "all" || (!state && named)) return true;
      if (state === "fixed") return problem.status === "resolved";
      if (state === "known") return problem.known;
      if (problem.status !== "open") return false;
      return state === "new" ? problem.first_seen >= call.from : !problem.known && problem.seen.n > 0;
    });
    const rows = kept.toSorted((a, b) => Number(b.status === "open") - Number(a.status === "open") || (asked.sort === "most" ? b.seen.n - a.seen.n : b.last_seen - a.last_seen));
    const known = there.filter((problem) => problem.known && problem.seen.n).length;
    const notes = !state && !named && known ? [`${count(known, "known issue")} not listed. query "state=known" lists them, "state=all" lists everything.`] : [];
    if (!rows.length) return { ...(await empty("logs", state && state !== "open" ? `${state} issues` : named ? "issues with these words" : "open issues nobody judged", asked, call)), notes };
    return { data: rows.slice(0, call.limit).map(problemRow), more: Math.max(0, rows.length - call.limit), notes };
  },

  requests: (asked, call) => events("requests", asked, call),
  logs: (asked, call) => events("logs", asked, call),

  /** One row per run, whatever its number of attempts. */
  async runs(asked, call) {
    await checkFields(asked.search, call);
    const params: Record<string, any> = scopeParams(scopeOf(scopeIn(call)));
    const all = `${where(scopeOf(scopeIn(call)))} AND Kind = 'task' AND TaskId != ''`;
    // One of its tries matches.
    const matching = searchSql(asked.search, params);
    const order = { slowest: "ms DESC", most: "attempts DESC", newest: "at DESC" }[asked.sort ?? "newest"];
    const rows = await query<Counted<{ run: string; kind: string; key: string; at: number; ms: number; attempts: number; worker: string; why: string; error: string; code: string; unknown: number; refused: number }>>(
      `SELECT TaskId AS run, any(TaskKind) AS kind, any(LogAttributes['task.key']) AS key, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS at, max(DurationMs) AS ms, greatest(count(), max(toUInt32OrZero(LogAttributes['task.attempt']))) AS attempts,
        argMax(LogAttributes['workerId'], Timestamp) AS worker, argMax(LogAttributes['why'], Timestamp) AS why, argMax(LogAttributes['error.message'], Timestamp) AS error, argMax(LogAttributes['taskOutcome.code'], Timestamp) AS code,
        toUInt32OrZero(argMaxIf(LogAttributes['delivery.unknown'], Timestamp, mapContains(LogAttributes, 'delivery.name'))) AS unknown, toUInt32OrZero(argMaxIf(LogAttributes['delivery.failed'], Timestamp, mapContains(LogAttributes, 'delivery.name'))) AS refused, count() OVER () AS total
       FROM logs WHERE ${all}${matching.length ? ` AND TaskId IN (SELECT TaskId FROM logs WHERE ${[all, ...matching].join(" AND ")})` : ""} GROUP BY TaskId ORDER BY ${order} LIMIT ${call.limit}`,
      { params },
    );
    if (!rows.length) return empty("job runs", "job runs", asked, call);
    // As its page and the lists say it, and not as one of its tries did.
    const stands = await standing({ env: call.environment, to: call.now }, rows.map(({ run }) => run));
    return {
      data: rows.map((row) => filled({ ...ref("run", row.run), at: iso(row.at), says: [row.kind, row.key].filter(Boolean).join(" "), state: stateIn(stands.get(row.run)), why: row.why || row.error || row.code, sent: row.unknown ? "unknown: it may have left" : row.refused ? "refused" : undefined, tries: row.attempts > 1 ? row.attempts : undefined, worker: row.worker, took: lasting(row.ms) })),
      more: more(rows),
    };
  },

  async traces(asked, call) {
    const free = asked.query.replace(/\bms\s*>\s*(\d+)/, "duration>$1ms");
    const slowest = asked.sort === "slowest";
    const live = LIVE_ROUTE("RouteName");
    // They last the longest: taken away after the others were picked, they would leave none.
    const [{ rows, next }, kept] = await Promise.all([
      traceList({ ...scopeIn(call), q: free, limit: call.limit, ...(slowest && { sort: "duration", only: `NOT ${live}` }) }),
      slowest ? traceList({ ...scopeIn(call), q: free, limit: MOST_LIVE, only: live }) : { rows: [] },
    ]);
    const left = kept.rows.length ? [LEFT_OUT(kept.rows.length, MOST_LIVE)] : [];
    if (!rows.length && left.length) return { data: [], notes: left };
    if (!rows.length) return empty("traces", "traces", { ...asked, search: { words: [], filters: [] } }, call);
    return {
      data: rows.map((row) => filled({ ...ref("trace", row.id), at: iso(row.t), says: row.taskKind || (row.route ? `${row.method} ${row.route}` : row.root), status: row.status || undefined, took: lasting(row.duration), steps: row.spans, errors: row.errors || undefined })),
      notes: [...left, ...(next ? ["There are more. Raise limit, or ask for a shorter period."] : [])],
    };
  },

  async calls(asked, call) {
    const params: Record<string, any> = scopeParams(scopeOf(scopeIn(call)));
    const conditions = [where(scopeOf(scopeIn(call))), "PeerHost != ''", "DbStatement = ''", "SpanAttributes['db.system'] = ''"];
    const { provider, others } = await callFilters(asked.search, call);
    if (provider) {
      conditions.push("PeerHost = {host:String}");
      params.host = provider;
    }
    others.forEach(({ sql, value }, i) => {
      conditions.push(sql(`value${i}`));
      params[`value${i}`] = value;
    });
    asked.search.words.forEach((word, i) => {
      conditions.push(word === "failed" ? EXT_FAILED : `positionCaseInsensitive(concat(PeerHost, ' ', SpanName, ' ', StatusMessage, ' ', SpanAttributes['url.path'], ' ', SpanAttributes['url.full']), {word${i}:String}) > 0`);
      params[`word${i}`] = word;
    });
    const rows = await query<Counted<{ trace: string; span: string; at: number; host: string; method: string; path: string; status: number; ms: number; failed: number; message: string }>>(
      `SELECT TraceId AS trace, SpanId AS span, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, PeerHost AS host, ${EXT_METHOD} AS method, ${EXT_OP} AS path, HttpStatus AS status, Duration / 1e6 AS ms, ${EXT_FAILED} AS failed, StatusMessage AS message, count() OVER () AS total FROM spans WHERE ${conditions.join(" AND ")} ORDER BY ${asked.sort === "slowest" ? "Duration" : "Timestamp"} DESC LIMIT ${call.limit}`,
      { params },
    );
    if (!rows.length) return { data: [], nothing: await nothing("calls to providers", call, asked.query ? "calls that match" : "calls to providers") };
    return {
      data: rows.map((row) => filled({ ...ref("call", `${row.trace}/${row.span}`), at: iso(row.at), says: `${providerName(row.host)}: ${row.path.startsWith("/") ? `${row.method} ` : ""}${row.path}`, state: row.failed ? "failed" : "done", status: row.status || undefined, why: row.failed ? row.message || (row.status ? `HTTP ${row.status}` : "No cause recorded") : undefined, took: lasting(row.ms), in: `trace:${row.trace}` })),
      more: more(rows),
    };
  },

  async accounts(asked, call) {
    const matches = onlyWords(asked, "Accounts");
    const who = await peopleFor(call);
    const rows = await query<{ id: string; people: number; requests: number; failed: number; refused: number; at: number }>(
      `SELECT AccountId AS id, uniqExactIf(UserId, UserId != '') AS people, countIf(Kind = 'request') AS requests, countIf(Status >= 500 OR (Kind = 'task' AND Outcome = 'failed')) AS failed, countIf(Status >= 400 AND Status < 500) AS refused, toUnixTimestamp(max(Timestamp)) * 1000 AS at FROM logs WHERE ${where(scopeOf(scopeIn(call)))} AND AccountId != '' GROUP BY id ORDER BY ${asked.sort === "most" ? "requests" : "at"} DESC LIMIT 5000`,
      { params: scopeParams(scopeOf(scopeIn(call))) },
    );
    const found = rows.map((row) => ({ ...row, name: who.account(row.id)!.name })).filter(({ id, name }) => matches(`${id} ${name}`));
    if (!found.length) return empty("people", "accounts", asked, call);
    return {
      data: found.slice(0, call.limit).map(({ id, name, people, requests, failed, refused, at }) => filled({ ...ref("account", id), at: iso(at), says: name, people: people || undefined, requests, failed: failed || undefined, refused: refused || undefined })),
      more: Math.max(0, found.length - call.limit),
      notes: who.shown ? undefined : ["Names are hidden: you may not see who people are."],
    };
  },

  async people(asked, call) {
    const matches = onlyWords(asked, "People");
    const who = await peopleFor(call);
    const rows = await query<{ id: string; account: string; requests: number; failed: number; refused: number; at: number }>(
      `SELECT UserId AS id, anyIf(AccountId, AccountId != '') AS account, countIf(Kind = 'request') AS requests, countIf(Status >= 500 OR (Kind = 'task' AND Outcome = 'failed')) AS failed, countIf(Status >= 400 AND Status < 500) AS refused, toUnixTimestamp(max(Timestamp)) * 1000 AS at FROM logs WHERE ${where(scopeOf(scopeIn(call)))} AND UserId != '' GROUP BY id ORDER BY ${asked.sort === "most" ? "requests" : "at"} DESC LIMIT 5000`,
      { params: scopeParams(scopeOf(scopeIn(call))) },
    );
    const found = rows.map((row) => ({ ...row, person: who.person(row.id)!, of: who.account(row.account) })).filter(({ id, person, of }) => matches(`${id} ${person.name} ${of?.name ?? ""} ${of?.id ?? ""}`));
    if (!found.length) return { ...(await empty("people", "people", asked, call)), notes: who.shown ? undefined : ["You may not see names here, so only ids can be searched."] };
    return {
      data: found.slice(0, call.limit).map(({ person, of, ...row }) => filled({ id: person.id, url: person.url, at: iso(row.at), says: person.name, account: of?.name, requests: row.requests, failed: row.failed || undefined, refused: row.refused || undefined })),
      more: Math.max(0, found.length - call.limit),
      notes: who.shown ? undefined : ["Names are hidden: you may not see who people are."],
    };
  },

  async releases(asked, call) {
    const matches = onlyWords(asked, "Releases");
    const { rows, running } = await releases({ env: call.environment });
    const found = rows.filter(({ version, declaredBy }) => matches(`${version} ${declaredBy}`));
    const waiting = notSeen(call.environment, rows, call.now).filter(({ version, declared_by }) => matches(`${version} ${declared_by}`));
    const listed = [
      ...waiting.map(({ version, at, declared_by, answer, state }) => ({ ...ref("release", version), at: iso(at), says: answer.says, state, by: declared_by })),
      ...found.map((row) => ({ ...ref("release", row.version), at: iso(row.first), says: releaseEffect({ ...row, cameBack: row.regressedIssues }).says, state: running.some(({ version }) => version === row.version) ? "running" : "replaced", by: row.declaredBy })),
    ].toSorted((a, b) => b.at.localeCompare(a.at));
    if (!listed.length) return empty("releases", "releases", asked, call);
    return {
      data: listed.slice(0, call.limit),
      more: Math.max(0, listed.length - call.limit),
      notes: ["The last 20 releases, whatever the period."],
    };
  },

  async flows(asked, call) {
    const [word, ...others] = asked.search.words;
    onlyWords(asked, "Flows");
    const scope = scopeOf({ ...scopeIn(call), from: Math.min(call.from, call.now - 7 * DAY) });
    const [week, now, visits] = await Promise.all([processSummaries({ ...scope, from: call.now - 7 * DAY }), processesNow(call), visitFlows(scopeIn(call), call.actor)]);
    if (!now.length && !visits.length) return { data: [], nothing: { because: "not collected", says: "No flow is defined for this app, so Vigie follows none. A flow is written in code, in the app." } };
    const ofVisits = visits.map(({ id, title, began, done, drop, steps }) => filled({ ...ref("flow", id), says: title, state: drop ? "fewer than usual" : "healthy", fewerAt: drop ?? undefined, began, done, reached: steps.map(({ label, reached }) => `${label} ${reached.toLocaleString("en-GB")}`).join(", ") }));
    const all = [...now.map(({ id, title, stuck, late, underWay, finished, ended }) => {
      const over = week.find((process) => process.id === id);
      return filled({ ...ref("flow", id), says: title, state: stuck ? "stuck" : late ? "late" : "healthy", underWay, stuck: stuck || undefined, late: late || undefined, finished, ended: ended?.length ? ended.map(({ as, count }) => `${as} ${count}`).join(", ") : undefined, in7Days: over && filled({ started: over.started, done: over.completed, late: over.stuck || undefined, failed: over.failed || undefined }) });
    }), ...ofVisits];
    if (!word) return { data: all, notes: [...(now.length ? ["What is so now and over the last hour, as on the page Flows. in7Days is counted over 7 days."] : []), ...(visits.length ? ["began, done and reached are visits, over the period you ask for."] : [])] };
    const named = all.filter(({ id, says }) => asked.search.words.every((each) => `${id} ${says}`.toLowerCase().includes(each.toLowerCase())));
    // A word that names no flow is what one of them follows, such as an order, or a state.
    const instances = (
      await Promise.all(
        followed().map(async ({ id }) => {
          const { attention, recent, subject } = await processDetail({ ...scopeIn(call), from: scope.from, id });
          const held = attention.map(({ key, state, at, why, waited }) => ({ key, state, at, why, waited }));
          const others = recent.filter(({ key }) => !held.some((each) => each.key === key)).map(({ key, state }) => ({ key, state, at: "", why: "", waited: 0 }));
          return [...held, ...others].map((each) => ({ ...each, process: id, subject, state: each.state === "stuck" ? "late" : each.state }));
        }),
      )
    ).flat();
    const found = instances.filter((each) => [word, ...others].every((part) => `${each.key} ${each.state} ${each.process}`.toLowerCase().includes(part.toLowerCase())));
    if (named.length && !others.length) return { data: named };
    if (!found.length) return { data: [], nothing: { because: "none", says: `Nothing that a flow follows matches "${asked.query}" in 7 days.${closestKey(word, instances)}` } };
    return {
      data: found.slice(0, call.limit).map((each) => filled({ ...ref("flow", `${each.process}/${each.key}`), says: `${each.subject} ${each.key}`, state: each.state, waitingAt: each.at, waited: each.waited ? lasting(each.waited) : undefined, why: each.why })),
      more: Math.max(0, found.length - call.limit),
    };
  },

  async routes(asked, call) {
    const matches = onlyWords(asked, "Routes");
    const answer = await requests(scopeIn(call));
    const rows = answer.tab === "matched" ? answer.rows : [];
    const named = rows.filter(({ method, route }) => matches(`${method} ${route}`));
    const live = asked.sort === "slowest" ? named.filter(({ route }) => isLiveRoute(route)) : [];
    const found = named.filter((row) => !live.includes(row));
    const notes = live.length ? [`Left out, because they keep a connection open on purpose and are not slow: ${asNames(live.map(({ method, route }) => `${method} ${route}`))}.`] : undefined;
    if (!found.length && notes) return { data: [], notes };
    if (!found.length) return empty("requests", "routes", asked, call);
    const sorted = found.toSorted((a, b) => (asked.sort === "slowest" ? b.p95 - a.p95 : b.count - a.count));
    return {
      data: sorted.slice(0, call.limit).map((row) => filled({ ...ref("route", `${row.method} ${row.route}`), says: `${row.method} ${row.route}`, requests: row.count, failed: Math.round((row.errors / 100) * row.count) || undefined, average: lasting(row.avg), averageBefore: row.prevCount ? lasting(row.prevAvg) : undefined, slowest5pc: lasting(row.p95) })),
      more: Math.max(0, sorted.length - call.limit),
      notes,
    };
  },

  async alerts(asked, call) {
    const matches = onlyWords(asked, "Alerts");
    const found = alertsHere(call).filter(({ name, state, id }) => matches(`${name} ${state} ${id}`));
    if (!found.length) return { data: [], nothing: { because: "none", says: ALERTS_ELSEWHERE(call) ?? (asked.query ? "No alert matches." : "No alert is set up here.") } };
    return {
      data: found.slice(0, call.limit).map((alert) => filled({ ...ref("alert", alert.id), at: alert.last_fired ? iso(alert.last_fired) : undefined, says: alert.name, state: alert.paused ? "paused" : alert.error ? "cannot be checked" : alert.state === "firing" ? "firing" : "quiet", since: alert.state === "firing" && alert.since ? iso(alert.since) : undefined, why: alert.error, firedIn30Days: alert.fired30d })),
      more: Math.max(0, found.length - call.limit),
    };
  },
};

const closestKey = (word: string, instances: { key: string }[]) => {
  const near = closest(word, instances.map(({ key }) => key));
  return near ? ` Did you mean "${near}"?` : "";
};

/** Requests, or every log line and event. */
async function events(what: "requests" | "logs", asked: Asked, call: Call): Promise<Result> {
  await checkFields(asked.search, call);
  const scope = scopeOf(scopeIn(call));
  const params: Record<string, any> = scopeParams(scope);
  const conditions = [where(scope), what === "requests" ? "Kind = 'request'" : IS_LINE, ...searchSql(asked.search, params)];
  const slowest = asked.sort === "slowest";
  const [rows, live] = await Promise.all([
    query<Counted<{ log: string; trace: string; at: number; kind: string; level: string; service: string; body: string; method: string; route: string; job: string; operation: string; status: number; ms: number; outcome: string; why: string; error: string; user: string; version: string; attrs: Record<string, string> }>>(
      `SELECT EventId AS log, TraceId AS trace, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at, Kind AS kind, SeverityText AS level, ServiceName AS service, Body AS body, Method AS method, Route AS route, TaskKind AS job, Operation AS operation, Status AS status, DurationMs AS ms, Outcome AS outcome, LogAttributes['why'] AS why, LogAttributes['error.message'] AS error, UserId AS user, ServiceVersion AS version, LogAttributes AS attrs, count() OVER () AS total
       FROM logs WHERE ${[...conditions, ...(slowest ? [`NOT ${LIVE_LOG}`] : [])].join(" AND ")} ORDER BY ${slowest ? "DurationMs" : "Timestamp"} DESC LIMIT ${call.limit}`,
      { params },
    ),
    slowest ? query<{ n: number }>(`SELECT count() AS n FROM logs WHERE ${[...conditions, LIVE_LOG].join(" AND ")}`, { params }) : [],
  ]);
  const left = live[0]?.n ?? 0;
  const notes = left ? [LEFT_OUT(left)] : undefined;
  if (!rows.length && notes) return { data: [], notes };
  if (!rows.length) return empty(what, what, asked, call);
  const who = await peopleFor(call);
  const reader = readerOf(call.environment);
  return {
    data: rows.map((row) => {
      const own = row.job || row.operation || row.body || row.error;
      const read = reader.of(row.attrs, { service: row.service, version: row.version, level: row.level, environment: call.environment, traceId: row.trace, message: own });
      const { title } = read.drawn();
      const failed = row.status >= 500 || row.outcome === "failed" || ["error", "fatal"].includes(row.level);
      const isRequest = row.kind === "request";
      return filled({
        ...(isRequest && row.trace ? ref("request", row.trace) : ref("log", row.log)),
        at: iso(row.at),
        says: isRequest ? `${row.method} ${row.route || "(no route)"}` : (title ?? own),
        // As people read it: what the app chose to show of its fields.
        shows: [isRequest && title, read.figures()].filter(Boolean).join(", ") || undefined,
        status: row.status || undefined,
        level: what === "logs" ? row.level : undefined,
        service: row.service,
        // Never an empty why: an agent reads it as "there is no reason".
        why: row.why || row.error || (failed ? "No cause recorded. open it for the closest error." : undefined),
        took: row.ms ? lasting(row.ms) : undefined,
        who: who.person(row.user)?.name,
        in: !isRequest && row.trace ? `trace:${row.trace}` : undefined,
      });
    }),
    more: more(rows),
    notes,
  };
}

async function callFilters({ filters }: Search, call: Call) {
  let provider: string | undefined;
  const others: { sql: (param: string) => string; value: string | number }[] = [];
  const SYMBOLS: Record<string, string> = { is: "=", not: "!=", gt: ">", gte: ">=", lt: "<", lte: "<=" };
  for (const { field, op, values } of filters) {
    const value = values[0]!;
    const symbol = SYMBOLS[op];
    if (["provider", "host"].includes(field) && op === "is") provider = await hostOf(value, call);
    else if (field === "status" && symbol) others.push({ sql: (param) => `HttpStatus ${symbol} {${param}:UInt32}`, value: Number(value) });
    else if (field === "durationMs" && symbol) others.push({ sql: (param) => `Duration / 1e6 ${symbol} {${param}:Float64}`, value: Number(value) });
    else if (field === "service" && op === "is") others.push({ sql: (param) => `ServiceName = {${param}:String}`, value });
    else refuse(`Calls cannot be found by ${field}.`, "Use words, failed, provider=, status, ms or service=.");
  }
  return { provider, others };
}
