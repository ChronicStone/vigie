import { TOOK } from "../../lib/took.ts";
import { asNames } from "../../lib/as-name.ts";
import { environmentSaid } from "../place.ts";
import { issueSql } from "../../state/grouping.ts";
import { z } from "zod";
import { type Answer, certain, count, lasting } from "../../answers/answer.ts";
import { releaseEffect } from "../../answers/release-effect.ts";
import { EXT_FAILED } from "../../api/backend.ts";
import { dt } from "../../api/http.ts";
import { modelCallsIn } from "../../api/model-calls.ts";
import { type IssueDb, releases } from "../../api/reliability.ts";
import { query } from "../../lib/clickhouse.ts";
import { readable } from "../../state/readable.ts";
import { filled } from "../envelope.ts";
import { idFor, idOf, type Kind } from "../ids.ts";
import { LIVE_LOG } from "../../lib/live.ts";
import { DAY, iso, type Period, periodOf } from "../period.ts";
import { nameOf } from "../problems.ts";
import { refuse } from "../refuse.ts";
import { checkFields, HOW, type Search, searchOf, searchSql, spoken } from "../search.ts";
import { slowParts } from "../slow.ts";
import { providerName } from "../trace-story.ts";
import { type Call, type Result, tool } from "../tool.ts";
import { people } from "../who.ts";
import { asksEvents, compareSomeEvents } from "./compare-events.ts";

export const compareTool = tool({
  name: "compare",
  about: 'What is different between two periods or two releases, the largest difference first, with the counts of both. a and b are two periods ("yesterday", "2026-12-24T08:00Z/2026-12-24T09:00Z"), or two releases ("2.8.0", "2.8.1"). Without b, a period is compared with the same length of time before it, and a release with the one before it. With only a route or a job as a ("route:GET /orders", "job:parcels.book"), its slowest traces are compared with its usual ones. With "events:" and a search as a ("events:kind=ssr.render firstByte>300", "events:operation=checkout level=error"), what those events have in common that the others of their kind do not: which field, which value, in how many of each. b can be a second "events:" search.',
  rows: 12,
  input: z.strictObject({
    a: z.string().min(1).describe('A period, a release, a route, a job, or "events:" and a search.'),
    b: z.string().min(1).optional(),
    query: z.string().optional().describe(`Compare only what matches. ${HOW}`),
  }),
  async run({ a, b, query: asked = "" }, call) {
    if (asksEvents(a) || asksEvents(b)) return compareSomeEvents(a, b, asked, call);
    const work = idOf(a);
    if (work.kind === "route" || work.kind === "job") return slowAndUsual(work.kind, work.value, b, call);
    const search = searchOf(asked);
    await checkFields(search, { ...call, from: call.now - 7 * DAY });
    const sides = (await releasesOf(a, b, call)) ?? periodsOf(a, b, call);
    return differences(sides, search, call);
  },
});

type Side = Period & { name: string; version?: string };
/** `before` and `after` in the order that makes "more" mean "since then". */
type Sides = { before: Side; after: Side; answer?: Answer; notes: string[] };

async function slowAndUsual(kind: "route" | "job", value: string, b: string | undefined, call: Call): Promise<Result> {
  if (b) refuse(`${kind}:${value} is compared with itself: its slow traces with its usual ones.`, `Leave b out. To compare two periods, put them in a and b, and ${kind === "route" ? "the route" : "the job"} in query.`);
  const [method = "", ...route] = value.split(" ");
  const { answer, slow, usual, rows } = await slowParts(kind === "job" ? { job: value } : { route: { method, route: route.join(" ") } }, call);
  if (!slow.traces) return { data: [], nothing: { because: "not collected", says: `No trace of ${value} was kept in this period.` } };
  const side = ({ traces, took }: { traces: number; took: number }) => ({ traces, took: lasting(took) });
  return { data: { id: idFor(kind, value), says: answer.says, sure: answer.sure, proof: answer.proof, slow: side(slow), usual: side(usual), parts: rows.slice(0, call.limit) }, understood: "the slowest 5% of its traces against those in the middle" };
}

const known = (text: string) => text.replace(/^release:/, "");
async function releasesOf(a: string, b: string | undefined, call: Call): Promise<Sides | undefined> {
  if (/^\d+(\.\d+)?\s*[mhdw]$/i.test(a) || /^(today|yesterday|now)$/.test(a) || /^\d{4}-\d{2}-\d{2}/.test(a)) return undefined;
  const { rows } = await releases({ env: call.environment });
  const find = (text: string) => rows.find(({ version }) => version === known(text));
  const [one, two] = [find(a), b === undefined ? undefined : find(b)];
  if (!one || (b !== undefined && !two)) return refuse(`"${one ? b : a}" is neither a time nor a release of ${environmentSaid(call)}.`, `Releases: ${asNames(rows.slice(0, 5).map(({ version }) => version)) || "none seen"}. Times look like "yesterday" or "24h".`);
  const other = two ?? rows[rows.indexOf(one) + 1];
  if (!other) return refuse(`Vigie saw no release before ${one.version}.`, "Give two releases, or two periods.");
  const [older, newer] = one.first <= other.first ? [one, other] : [other, one];
  if (older === newer) return refuse("a and b are the same release.");
  // The same length on both sides, the last of the old one and the first of the new one.
  const length = Math.max(60_000, Math.min(DAY, newer.last - newer.first, older.last - older.first));
  return {
    before: { name: older.version, version: older.version, from: older.last - length, to: older.last },
    after: { name: newer.version, version: newer.version, from: newer.first, to: newer.first + length },
    answer: rows.indexOf(older) === rows.indexOf(newer) + 1 ? releaseEffect({ ...newer, cameBack: newer.regressedIssues }) : undefined,
    notes: [`${lasting(length)} of each: the last of ${older.version} and the first of ${newer.version}. Another time of day can explain a part.`],
  };
}

function periodsOf(a: string, b: string | undefined, call: Call): Sides {
  const one = periodOf(a, call.now, "a");
  const length = one.to - one.from;
  // "today" against "yesterday" at 9 in the morning: compare the same hours.
  const two = b === undefined ? { from: one.from - length, to: one.from } : periodOf(b, call.now, "b");
  const [first, last] = one.from <= two.from ? [one, two] : [two, one];
  const name = ({ from, to }: Period) => `${iso(from)}/${iso(to)}`;
  const uneven = first.to - first.from !== last.to - last.from;
  return { before: { ...first, name: name(first) }, after: { ...last, name: name(last) }, notes: uneven ? [`The two are not the same length (${lasting(first.to - first.from)} and ${lasting(last.to - last.from)}), so counts are compared per hour.`] : [] };
}

type Count = { n: number; failed: number; ms: number };
type Row = { what: string; name: string; n0: number; n1: number; f0: number; f1: number; ms0: number; ms1: number };
type Difference = { weight: number; what: string; name: string; says: string[]; before: Count; after: Count };

/** What is grouped, from the most telling to the least. `kind` gives the name an id. */
const GROUPS: { what: string; kind?: Kind; name: string; where: string }[] = [
  { what: "route", kind: "route", name: "concat(Method, ' ', Route)", where: "Kind = 'request' AND Route != ''" },
  { what: "job", kind: "job", name: "TaskKind", where: "Kind = 'task'" },
  { what: "account", kind: "account", name: "AccountId", where: "AccountId != '' AND Kind = 'request'" },
  { what: "worker", name: "LogAttributes['workerId']", where: "Kind = 'task' AND LogAttributes['workerId'] != ''" },
  { what: "issue", kind: "issue", name: "Fingerprint", where: "Fingerprint != ''" },
];

async function differences({ before, after, answer, notes }: Sides, search: Search, call: Call): Promise<Result> {
  const params: Record<string, any> = { env: call.environment, from: dt(Math.min(before.from, after.from)), to: dt(Math.max(before.to, after.to)), start0: dt(before.from), end0: dt(before.to), start1: dt(after.from), end1: dt(after.to), version0: before.version ?? "", version1: after.version ?? "" };
  const mine = searchSql(search, params);
  const inside = (i: 0 | 1) => `(Timestamp >= toDateTime64({start${i}:String}, 3) AND Timestamp ${i ? "<=" : "<"} toDateTime64({end${i}:String}, 3) AND ({version${i}:String} = '' OR ServiceVersion = {version${i}:String}))`;
  const measured = (failed: string, ms: string) => ([0, 1] as const).map((i) => `countIf(${inside(i)}) AS n${i}, countIf(${inside(i)} AND ${failed}) AS f${i}, ifNotFinite(avgIf(${ms}, ${inside(i)}), 0) AS ms${i}`).join(", ");
  const here = "Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3)";
  const logs = (name: string, where: string, limit = 300) => `SELECT ${name} AS name, ${measured("(Status >= 500 OR Outcome = 'failed' OR SeverityText IN ('error', 'fatal'))", TOOK)} FROM logs WHERE ${[here, `(${where})`, `NOT ${LIVE_LOG}`, ...mine].join(" AND ")} GROUP BY name ORDER BY abs(toInt64(n1) - toInt64(n0)) DESC LIMIT ${limit}`;
  const models = mine.length ? null : await modelCallsIn({ env: call.environment, from: params.from, to: params.to });
  const [totals, groups, providers, ai, spent] = await Promise.all([
    query<Omit<Row, "what">>(logs("Kind", "Kind IN ('request', 'task')"), { params }),
    Promise.all(GROUPS.map(async ({ what, name, where }) => (await query<Omit<Row, "what">>(logs(what === "issue" ? issueSql(call.environment) : name, where), { params })).map((row): Row => ({ what, ...row })))),
    // Spans do not carry the fields a search is about, so a search looks at events only.
    mine.length ? [] : query<Omit<Row, "what">>(`SELECT PeerHost AS name, ${measured(EXT_FAILED, "Duration / 1e6")} FROM spans WHERE ${here} AND PeerHost != '' AND DbStatement = '' AND SpanAttributes['db.system'] = '' GROUP BY name`, { params }),
    models ? query<Omit<Row, "what"> & { c0: number; c1: number }>(`SELECT Feature AS name, ${measured("Failed", "Ms")}, sumIf(Cost, ${inside(0)}) AS c0, sumIf(Cost, ${inside(1)}) AS c1 FROM ${models} GROUP BY name`, { params }) : [],
    query<{ p0: number; p1: number }>(`SELECT ${([0, 1] as const).map((i) => `uniqExactIf(UserId, ${inside(i)} AND UserId != '') AS p${i}`).join(", ")} FROM logs WHERE ${[here, ...mine].join(" AND ")}`, { params }),
  ]);
  const hours = [before, after].map(({ from, to }) => (to - from) / 3_600_000) as [number, number];
  const rows = [...groups.flat(), ...providers.map((row): Row => ({ what: "provider", ...row })), ...ai.map((row): Row => ({ what: "AI feature", ...row }))];
  const seen = rows.some(({ n0, n1 }) => n0 + n1 > 0);
  const understood = [`${before.name} against ${after.name}`, (search.words.length || search.filters.length) && spoken(search)].filter(Boolean).join(", where ");
  if (!seen) return { data: [], understood, notes, nothing: { because: "not collected", says: "Nothing reached Vigie in either of them that matches." } };
  const who = await people(call);
  const problems = new Map(readable().query<IssueDb, [string]>("SELECT * FROM issues WHERE environment = ?").all(call.environment).map((issue) => [issue.fingerprint, nameOf(issue)]));
  const named = (what: string, name: string) => (what === "account" ? who.account(name)!.name : what === "provider" ? providerName(name) : what === "issue" ? (problems.get(name) ?? name) : name);
  const found = rows.flatMap((row) => differencesOf(row, rows, hours, named(row.what, row.name))).toSorted((a, b) => b.weight - a.weight);
  const kindOf = (what: string): Kind | undefined => (what === "provider" ? "provider" : GROUPS.find((group) => group.what === what)?.kind);
  const total = (kind: string) => {
    const row = totals.find(({ name }) => name === kind);
    return row && { before: shown({ n: row.n0, failed: row.f0, ms: row.ms0 }), after: shown({ n: row.n1, failed: row.f1, ms: row.ms1 }) };
  };
  const money = (usd: number) => `$${usd.toFixed(2)}`;
  const [other] = spent;
  const [cost0, cost1] = [ai.reduce((sum, { c0 }) => sum + (c0 ?? 0), 0), ai.reduce((sum, { c1 }) => sum + (c1 ?? 0), 0)];
  const says = answer ?? (found[0] ? certain(found[0].says[0]!) : certain("Nothing differs enough to be sure", "A difference counts from half as much again, on 20 cases or more."));
  return {
    understood,
    data: filled({
      says: says.says,
      sure: says.sure,
      proof: says.proof,
      totals: filled({ requests: total("request"), jobs: total("task"), people: other && (other.p0 || other.p1) ? { before: other.p0, after: other.p1 } : undefined, aiCost: cost0 || cost1 ? { before: money(cost0), after: money(cost1) } : undefined }),
      differences: found.slice(0, call.limit).map(({ what, name, says: said, before: was, after: is }) => filled({ id: kindOf(what) && idFor(kindOf(what)!, name), what, says: said.join(". "), before: shown(was), after: shown(is) })),
    }),
    notes: [...notes, ...(found.length > call.limit ? [`${found.length - call.limit} smaller differences are left out.`] : [])],
  };
}

const shown = ({ n, failed, ms }: Count) => filled({ n, failed: failed || undefined, average: ms ? lasting(ms) : undefined });

const OF: Record<string, (name: string) => string> = { route: (name) => `requests to ${name}`, job: (name) => `${name} runs`, account: (name) => `requests from ${name}`, provider: (name) => `calls to ${name}`, worker: (name) => `jobs on ${name}`, "AI feature": (name) => `AI calls for ${name}` };
const HALF_AGAIN = 1.5;
const FEWEST = 20;
const FEWEST_FAILURES = 3;
const WORTH_MS = 50;

/** How one group changed: how much of it there is, how often it fails, how long it takes. Each only when it is no accident. */
function differencesOf(row: Row, all: readonly Row[], [h0, h1]: [number, number], name: string): Difference[] {
  const { what, n0, n1, f0, f1, ms0, ms1 } = row;
  const before = { n: n0, failed: f0, ms: ms0 };
  const after = { n: n1, failed: f1, ms: ms1 };
  const same = all.filter((each) => each.what === what);
  const of = (value: (each: Row) => number) => Math.max(1e-9, same.reduce((sum, each) => sum + value(each), 0));
  const [r0, r1] = [n0 / h0, n1 / h1];
  const found: { weight: number; says: string }[] = [];
  if (Math.max(n0, n1) >= FEWEST && (r1 >= r0 * HALF_AGAIN || r0 >= r1 * HALF_AGAIN)) {
    const says = !n0 ? `${name} is new: ${count(n1, "time")}` : !n1 ? `${name} stopped: ${count(n0, "time")} before, none after` : `${name} happened ${r1 > r0 ? times(r1 / r0, "more") : times(r0 / r1, "less")}: ${n1.toLocaleString("en-GB")}, against ${n0.toLocaleString("en-GB")} before`;
    found.push({ weight: Math.abs(r1 - r0) / Math.max(of((each) => each.n0 / h0), of((each) => each.n1 / h1)), says });
  }
  const [e0, e1] = [n0 ? f0 / n0 : 0, n1 ? f1 / n1 : 0];
  // A problem is a failure already: that it fails says nothing.
  if (what !== "issue" && Math.max(f0, f1) >= FEWEST_FAILURES && Math.abs(e1 - e0) >= 0.01 && (e1 >= e0 * HALF_AGAIN || e0 >= e1 * HALF_AGAIN)) {
    const share = (value: number) => `${Math.round(value * 1000) / 10}%`;
    // Failures are what people come here for, so they count double.
    found.push({ weight: (2 * Math.abs(f1 / h1 - f0 / h0)) / Math.max(of((each) => each.f0 / h0), of((each) => each.f1 / h1)), says: `${share(e1)} of ${(OF[what] ?? ((it: string) => it))(name)} fail, against ${share(e0)} before` });
  }
  if (n0 >= FEWEST && n1 >= FEWEST && Math.abs(ms1 - ms0) >= WORTH_MS && (ms1 >= ms0 * HALF_AGAIN || ms0 >= ms1 * HALF_AGAIN)) {
    found.push({ weight: (Math.abs(ms1 - ms0) * Math.min(r0, r1)) / Math.max(of((each) => (each.ms0 * each.n0) / h0), of((each) => (each.ms1 * each.n1) / h1)), says: `${name} takes ${lasting(ms1)} on average, against ${lasting(ms0)} before` });
  }
  if (!found.length) return [];
  const sorted = found.toSorted((a, b) => b.weight - a.weight);
  return [{ weight: sorted[0]!.weight, says: sorted.map(({ says }) => says), what, name: row.name, before, after }];
}
const times = (ratio: number, way: "more" | "less") => (ratio >= 10 ? `${Math.round(ratio)} times ${way}` : `${Math.round(ratio * 10) / 10} times ${way}`);
