import type { Process } from "../../sdk/v1.ts";
import { type Visit, visitsOf, worstFirst } from "../answers/visits.ts";
import { identity } from "../access/personal.ts";
import { followed } from "../definitions/followed.ts";
import { accountFacts, accountName, peopleLike, personName } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { issueSql, TIMES } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";
import { clockOf, DAY, paramsOf, SLOT } from "./clock.ts";
import { scopeOf, scopeParams, where, type ScopeInput } from "./http.ts";
import { type Households, households } from "./households.ts";
import { titleOf } from "./issues.ts";
import { projectHere } from "./place.ts";
import { shortKey, stepsOf, thingOf } from "./process-board.ts";
import { accountsWith, type Thing, thingsOf, thingsOfAccount } from "./things.ts";
import { FOLLOWED, readQueues, stillFailed } from "./queues.ts";
import { type IssueDb } from "./reliability.ts";
import { inWords } from "./runs.ts";
import { keep } from "./keep.ts";

/** A customer is an account, and someone without one is a customer of their own. */
export const CUSTOMER = "if(AccountId != '', AccountId, UserId)";
export const MS = (column: string) => `toUnixTimestamp64Milli(toDateTime64(${column}, 3))`;
/** Somebody asked for it: a program with a key and a provider that calls back are not a visit. */
export const BY_HAND = "Kind = 'request' AND UserId != '' AND Field_apiKey_id = ''";
/** They are on the site: they asked for something less than this ago. */
const NOW = 5 * 60_000;
const ERRORS = "(Status >= 500 OR SeverityText IN ('error', 'fatal'))";

export type Trouble = {
  id: string;
  /** Since when it waits, or when it last happened. */
  at: number;
  kind: "queue" | "service";
  /** "Order 7781" */
  name: string;
  /** "Order 7781 waits", "Card declined is not handled" */
  says: string;
  waits: boolean;
  times: number;
  /** Two customers with the same one have the same problem. */
  cause: string;
  /** Its page, and the page of its cause. */
  to: string;
  causeTo: { label: string; to: string } | null;
  /** The job that has to run again. */
  run: string;
  /** Which job that is a run of. */
  job: string;
  /** Who met it, when one person did. */
  person: string;
  /** What this customer waits for, when it is a thing of the app. */
  road?: { process: string; key: string };
};
/** One order, one invoice: when each of its steps came and went. `to` is 0 while it is there. */
export type Way = { name: string; to: string; began: number; ended: number; bad: boolean; /** The step it is at, in the words of the app, and since when. Empty when it is through. */ step: string; since: number; parts: { from: number; to: number; bad: boolean }[] };

/** The way of one thing through all of its flows. Where it stands is said by the flow that is wrong, or else by the one that is not over. */
function asOneWay(found: Way[]): Way {
  const some = found.filter(({ began, ended }, i) => found.findIndex((other) => other.began === began && other.ended === ended) === i);
  const [now = some[0]!] = some.toSorted((a, b) => Number(b.bad) - Number(a.bad) || Number(!b.ended) - Number(!a.ended) || b.ended - a.ended);
  return { ...now, began: Math.min(...some.map(({ began }) => began)), parts: some.flatMap(({ parts }) => parts) };
}

export const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const labelOf = (process: Parameters<typeof stepsOf>[0], kind: string) => stepsOf(process).find(({ step }) => step.kind === kind)?.step.label ?? kind;
const pathTo = (process: string, key: string) => { const thing = thingOf(key); return thing ? `/entities/${encodeURIComponent(thing.entity)}/${encodeURIComponent(thing.id)}` : `/flows/${encodeURIComponent(process)}/${encodeURIComponent(key)}`; };

/** What goes wrong for each customer, and the things of theirs that are on their way. The same for the list and for each page. */
export function troubles(input: ScopeInput) {
  const { env, from, to, services = "" } = input;
  // Whoever may not know who people are reads aliases: their answer is never the one of someone else.
  return keep(`customers ${projectHere() ?? ""} ${identity("person", "-", env)} ${env} ${services} ${Math.round((to - from) / 60_000)} ${Math.floor(to / 15_000)}`, 15_000, () => readTroubles(input));
}

async function readTroubles(input: ScopeInput) {
  const scope = scopeOf(input);
  const steps = followed().flatMap((process) => stepsOf(process).map(({ step }) => step.kind));
  const [{ queues, runs }, errors, failed, { accountOf }] = await Promise.all([
    readQueues(input, "", FOLLOWED),
    query<{ who: string; person: string; issue: string; n: number; at: number; says: string; work: string; trace: string }>(
      `SELECT ${CUSTOMER} AS who, UserId AS person, ${issueSql(input.env)} AS issue, ${TIMES} AS n, ${MS("max(Timestamp)")} AS at, argMax(if(LogAttributes['error.message'] != '', LogAttributes['error.message'], LogAttributes['exception.message']), Timestamp) AS says, argMax(concat(Method, ' ', Route), Timestamp) AS work, argMax(TraceId, Timestamp) AS trace
       FROM logs WHERE ${where(scope)} AND Kind != 'task' AND ${ERRORS} AND who != '' GROUP BY who, person, issue ORDER BY at DESC LIMIT 5000`,
      { params: scopeParams(scope) },
    ),
    stillFailed(scope).then((still) => query<{ who: string; person: string; kind: string; id: string; key: string; at: number; issue: string }>(
      `SELECT ${CUSTOMER} AS who, any(UserId) AS person, TaskKind AS kind, TaskId AS id, any(LogAttributes['task.key']) AS key, ${MS("max(Timestamp)")} AS at, argMax(${issueSql(input.env)}, Timestamp) AS issue
       FROM logs WHERE ${where(scope)} AND Kind = 'task' AND TaskKind NOT IN {steps:Array(String)} AND who != '' AND ${still.sql} GROUP BY who, kind, id ORDER BY at DESC LIMIT 2000`,
      { params: { ...scopeParams(scope), ...still.params, steps } },
    )),
    households(input),
  ]);
  const found = new Map<string, Trouble[]>();
  const ways = new Map<string, Way[]>();
  const push = <T>(into: Map<string, T[]>, id: string, one: T) => { const who = accountOf(id) ?? id; void (into.get(who)?.push(one) ?? into.set(who, [one])); };
  const queueOf = (kind: string) => ({ label: "Open queue", to: `/jobs/kinds/${encodeURIComponent(kind)}` });

  for (const process of followed()) {
    // Those that went straight through are no trouble, and the page of a customer looks for its own.
    const { others } = await thingsOf(process, scope, runs, { start: scope.from, step: scope.to - scope.from, count: 1 });
    for await (const things of others) for (const thing of things) {
      const { key, account, road } = thing;
      if (!account) continue;
      const { way, place } = wayOf(process, thing, scope.from);
      const { name, to: path } = way;
      if (place) push(found, account, { id: `${process.id} ${key}`, at: place.since, kind: "queue", name, says: `${name} ${place.failed ? "stuck" : "waits"}`, waits: !place.failed, times: 1, cause: `${place.failed ? "gave up" : "waits"} ${place.kind} ${place.code}`, to: path, causeTo: queueOf(place.kind), run: place.run, job: place.kind, person: "", road: { process: process.id, key } });
      if (!road.ended || road.ended >= scope.from) push(ways, account, way);
    }
  }
  const stopped = new Set(queues.filter(({ blocker, late }) => blocker || late).map(({ id }) => id));
  const waiting = runs.filter(({ kind, state, accountId }) => accountId && !steps.includes(kind) && (state === "held" || (state === "waiting" && stopped.has(kind))));
  const [stuck, gone] = await Promise.all([inWords(waiting.map((run) => ({ ...run, about: "" })), input), inWords(failed.map((run) => ({ ...run, about: "" })), input)]);
  for (const run of stuck) push(found, run.accountId, { id: run.id, at: run.since, kind: "queue", name: run.said ? run.about : run.kind, says: `${run.said ? run.about : run.kind} waits`, waits: true, times: 1, cause: `waits ${run.kind}`, to: `/jobs/runs/${run.id}`, causeTo: queueOf(run.kind), run: run.id, job: run.kind, person: "" });
  for (const run of gone) push(found, run.who, { id: run.id, at: run.at, kind: "queue", name: run.said ? run.about : run.kind, says: `${run.said ? run.about : run.kind} failed`, waits: false, times: 1, cause: `gave up ${run.kind} ${run.issue}`, to: `/jobs/runs/${run.id}`, causeTo: queueOf(run.kind), run: run.id, job: run.kind, person: run.person });

  const issues = new Map(readable().query<IssueDb, [string]>("SELECT * FROM issues WHERE environment = ?").all(input.env).map((issue) => [issue.fingerprint, issue]));
  for (const { who, person, issue, n, at, says, work, trace } of errors) {
    const known = issues.get(issue);
    const cause = known ? { label: "Open issue", to: `/issues/${encodeURIComponent(issue)}` } : null;
    push(found, who, { id: `${issue} ${person}`, at, kind: "service", name: work.trim(), says: known ? titleOf(known) : upper(says) || `${work.trim()} failed`, waits: false, times: n, cause: `issue ${issue || work}`, to: trace ? `/traces/${trace}` : (cause?.to ?? ""), causeTo: cause, run: "", job: "", person });
  }
  // An order that goes through two flows is one order: the worst of it is its trouble.
  for (const [who, all] of found) {
    all.sort(worstFirst);
    found.set(who, all.filter((one, i) => !one.road || all.findIndex((other) => other.road && other.to === one.to) === i));
  }
  return { found, ways };
}

/** One thing as a line of its customer, and where it goes wrong. */
function wayOf(process: Process, { key, road }: Thing, from: number) {
  const short = shortKey(process, key);
  const wrong = road.at.filter((place) => (place.failed ? place.since >= from : place.late || place.state === "held"));
  const [place] = wrong.toSorted((a, b) => worstFirst({ at: a.since, waits: !a.failed }, { at: b.since, waits: !b.failed }));
  // What holds it up says where it is. A step that is only planned does not.
  const now = place ?? road.at.find(({ state }) => state !== "scheduled") ?? road.at[0];
  const way: Way = { name: short.length <= 12 ? `${upper(process.subject)} ${short}` : upper(process.subject), to: pathTo(process.id, key), began: road.began, ended: road.ended, bad: Boolean(place), step: now ? labelOf(process, now.kind) : "", since: now?.since ?? 0, parts: [...road.passed.map(({ from: came, to }) => ({ from: came, to, bad: false })), ...road.at.filter(({ state }) => state !== "scheduled").map((one) => ({ from: one.since, to: one.failed ? one.since : 0, bad: wrong.includes(one) }))] };
  return { way, place };
}
/** The things of one customer, the worst first: those that are on their way, and the last ones that went through. */
export async function waysOf(input: ScopeInput, account: string, most: number): Promise<Way[]> {
  const scope = scopeOf(input);
  const [{ ways }, ...through] = await Promise.all([troubles(input), ...followed().map(async (process) => (await thingsOfAccount(process, scope, account, most)).filter(({ road }) => road.ended >= scope.from).map((thing) => wayOf(process, thing, scope.from).way))]);
  // An order that goes through two flows is on one lane, with the steps of both.
  const all = Map.groupBy([...(ways.get(account) ?? []), ...through.flat()], ({ to }) => to);
  return [...all.values()].map(asOneWay).toSorted((a, b) => Number(b.bad) - Number(a.bad) || Number(!b.ended) - Number(!a.ended) || b.began - a.began);
}
/** Whose things have this in their name. "Order 7781" is asked for as "7781". */
async function withThing(input: ScopeInput, wanted: string) {
  const names = followed().map((process) => ({ process, name: wanted.startsWith(`${process.subject} `) ? wanted.slice(process.subject.length + 1).trim() : wanted })).filter(({ name }) => name);
  return new Set((await Promise.all(names.map(({ process, name }) => accountsWith(process, scopeOf(input), name)))).flat());
}

export type CustomerRow = {
  id: string;
  of: "accounts" | "people";
  name: string;
  /** Vigie knows them by their id only. */
  isId: boolean;
  plan: string;
  worth: number | null;
  requests: number;
  seen: number;
  isHere: boolean;
  /** When they asked for something, a program of theirs too. Whoever asked for nothing has the jobs that ran for them. */
  visits: Visit[];
  /** The worst one, and when each of them came. */
  trouble: (Pick<Trouble, "to" | "kind" | "says" | "waits" | "at" | "cause" | "causeTo"> & { times: number }) | null;
  marks: number[];
};
const MOST = 1000;
type Seen = { id: string; firm: number; requests: number; last: number; asked: number; slots: number[] };
/** What they asked counts before the jobs that ran for them. */
const slotsBoth = (a: Seen, b: Seen) => (Boolean(a.requests) === Boolean(b.requests) ? [...new Set([...a.slots, ...b.slots])] : (a.requests ? a : b).slots);
/** One line for each customer, with what only named a person of theirs. */
function byHome(seen: readonly Seen[], { accountOf }: Households) {
  const homes = new Map<string, Seen>();
  for (const one of seen) {
    const id = one.firm ? one.id : (accountOf(one.id) ?? one.id);
    const known = homes.get(id);
    homes.set(id, known ? { id, firm: 1, requests: known.requests + one.requests, last: Math.max(known.last, one.last), asked: Math.max(known.asked, one.asked), slots: slotsBoth(known, one) } : { ...one, id, firm: Number(one.firm || id !== one.id) });
  }
  return [...homes.values()];
}

export async function customerList(input: ScopeInput & { q?: string; only?: "trouble" | "here"; plan?: string }) {
  // A slot is an hour at most while the list draws hours or days: one that goes over midnight would light two days.
  const clock = clockOf(input, input.to - input.from > 8 * DAY ? 744 : 168);
  const wanted = input.q?.trim().toLowerCase() ?? "";
  const [seen, { found }, homes, theirs] = await Promise.all([
    query<Seen>(
      `SELECT ${CUSTOMER} AS id, max(AccountId != '') AS firm, countIf(Kind = 'request') AS requests, ${MS("max(Timestamp)")} AS last, if(countIf(${BY_HAND}) = 0, 0, ${MS(`maxIf(Timestamp, ${BY_HAND})`)}) AS asked, if(requests = 0, groupUniqArray(${SLOT("Timestamp")}), groupUniqArrayIf(${SLOT("Timestamp")}, Kind = 'request')) AS slots
       FROM logs WHERE ${where(clock.scope)} AND id != '' GROUP BY id ORDER BY last DESC LIMIT 20000`,
      { params: paramsOf(clock) },
    ),
    troubles(input),
    households(input),
    wanted ? withThing(input, wanted) : new Set<string>(),
  ]);
  const people = new Set(wanted ? peopleLike(wanted).map((id) => homes.accountOf(id) ?? id) : []);
  const matches = (id: string, name: string) => !wanted || people.has(id) || `${name} ${id} ${accountFacts(id)?.email ?? ""}`.toLowerCase().includes(wanted) || theirs.has(id);
  const everyone = byHome(seen, homes);
  const all = everyone.flatMap(({ id, firm, requests, last, asked, slots }): CustomerRow[] => {
    const name = (firm ? accountName(id) : personName(id)) || id;
    if (!matches(id, name)) return [];
    const facts = firm ? accountFacts(id) : undefined;
    const mine = found.get(id) ?? [];
    const [worst] = mine;
    const times = worst ? mine.reduce((sum, one) => sum + (one.cause === worst.cause ? one.times : 0), 0) : 0;
    const visits = visitsOf(slots, clock, asked || last);
    return [{
      id, of: firm ? "accounts" : "people", name, isId: name === id, plan: facts?.plan ?? "", worth: facts?.worth?.value ?? null, requests, seen: asked || last, isHere: asked > 0 && input.to - asked < NOW, visits,
      trouble: worst ? { to: worst.to, kind: worst.kind, says: worst.says, waits: worst.waits, at: worst.at, cause: worst.cause, causeTo: worst.causeTo, times } : null, marks: mine.map(({ at }) => at).filter((at) => at >= clock.start),
    }];
  });
  const plans = [...new Set(all.map(({ plan }) => plan).filter(Boolean))].toSorted();
  const here = all.filter(({ plan }) => !input.plan || plan === input.plan);
  const inTrouble = here.filter(({ trouble }) => trouble);
  const onSite = here.filter(({ isHere }) => isHere);
  const rows = (input.only === "trouble" ? inTrouble : input.only === "here" ? onSite : here).toSorted((a, b) => (input.only === "trouble" ? worstFirst(a.trouble!, b.trouble!) : b.seen - a.seen));
  const worth = everyone.map(({ id }) => accountFacts(id)?.worth).find(Boolean);
  return { from: clock.start, to: input.to, counts: { all: here.length, trouble: inTrouble.length, here: onSite.length }, plans, worth: worth ? { label: worth.label, currency: worth.currency ?? "" } : null, rows: rows.slice(0, MOST) };
}
export type CustomerList = Awaited<ReturnType<typeof customerList>>;
