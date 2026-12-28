import { type AppStepJson, type AskJson, type FilterJson } from "../../sdk/json/index.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { asked } from "../definitions/asked.ts";
import { spoken } from "../definitions/flows.ts";
import { vocabularyOf } from "../definitions/flow-lines.ts";
import { boundsOf } from "../definitions/show.ts";
import { definitionsOf } from "../definitions/store.ts";
import { type Journey } from "../definitions/understood.ts";
import { query } from "../lib/clickhouse.ts";
import { FOLLOWING } from "../query/meter.ts";
import { Refused } from "../query/refused.ts";
import { type Sql } from "../query/sql.ts";
import { milliseconds } from "../query/time.ts";
import { BY_DAY } from "../query/visit-facts.ts";
import { howMany } from "../query/went.ts";
import { issueSql } from "../state/grouping.ts";
import { readable } from "../state/readable.ts";
import { catalog } from "./catalog.ts";
import { clockOf, DAY, MINUTE } from "./clock.ts";
import { type Actor, HttpError, scopeOf, type ScopeInput, scopeParams, where } from "./http.ts";
import { projectHere } from "./place.ts";
import { codeOf } from "./process-board.ts";

/** A flow that a visit or a person goes through: many begin, fewer finish, and nobody waits. */
export type VisitFlow = {
  id: string; title: string; follow: "visit" | "user"; /** All of it is done within this, in ms. */ within: number | null;
  began: number; done: number;
  /** Without those one may leave out: that takes a question for each. */
  steps: { name: string; label: string; reached: number; /** What it is on: "route:orders.pay". */ key: string; /** How many of those that began at each moment came to it, from `clock`. */ passed: number[] }[];
  clock: { start: number; step: number };
  /** The step that far fewer come to than usually do. */
  drop: string | null;
};
export type VisitStep = VisitFlow["steps"][number] & {
  optional: boolean;
  /** Of those at the step before. Null for the first. */
  share: number | null;
  /** The same over the days before. */
  usual: number | null;
  /** Far fewer come to it than usually do. */
  drop: boolean;
  /** Those who came to it lately, and may go on. */
  here: number;
  /** Where the others went who went no further, the most first. */
  left: { key: string; label: string; why: string; count: number; failed: boolean }[];
};
export type VisitFile = Omit<VisitFlow, "steps" | "drop"> & {
  now: number; steps: VisitStep[];
  /** Half of those that finished took less, in ms. */
  took: number | null;
  /** The same length of time, as the days before had it. Null: nothing was heard then. */
  usual: { through: number | null; began: number; done: number } | null;
  series: { through: (number | null)[]; began: number[]; done: number[]; took: (number | null)[] };
  /** The issue behind the drop, when one is known. */
  issue: string | null;
  code: Awaited<ReturnType<typeof codeOf>>;
};

export type Visited = Journey & { follow: "visit" | "user" };
const sumOf = (values: readonly number[]) => values.reduce((sum, n) => sum + n, 0);
export const flowsHere = () => Object.entries(vocabularyOf(projectHere() ?? DEFAULT_PROJECT).journeys).filter((one): one is [string, Visited] => typeof one[1].follow === "string");
export const visitNames = () => flowsHere().map(([key]) => key.slice("flow:".length));
export const isOfVisits = (id: string) => visitNames().includes(id);
export const labelOf = ({ name, label }: AppStepJson) => label ?? spoken(name);
/** Whoever came to a step came through those before it. */
const reachedOf = (last: readonly number[]) => last.map((_, i) => last.slice(i).reduce((sum, n) => sum + n, 0));

export const headOf = (key: string, { label, follow, within }: Visited) => ({ id: key.slice("flow:".length), title: label ?? spoken(key.slice("flow:".length)), follow, within: within ? milliseconds(within) : null });

const BARS = 48;
/** Fewer than this say nothing of what is usual. */
const FEWEST = 30;
const ENOUGH = 100;
const MOST_WAYS = 5;

/** The rows of a question on a flow, or why it cannot be asked. */
export async function followed<Row>(ask: () => Sql): Promise<Row[]> {
  try {
    const { text, params } = ask().render();
    return await query<Row>(text, { params, settings: { ...BY_DAY, ...FOLLOWING }, timeout: 20 });
  } catch (error) {
    throw error instanceof Refused ? new HttpError(422, [error.problem.says, error.problem.fix].filter(Boolean).join(" ")) : error;
  }
}

/** How many went how far, moment by moment, beside what is usual. The list and the page say the same. */
export async function comings(key: string, flow: Visited, input: ScopeInput, by: Actor, /** Only those visits. */ where: readonly FilterJson[] = []) {
  const project = projectHere() ?? DEFAULT_PROJECT;
  const { start, step, count } = clockOf(input, BARS);
  const { env, to } = input;
  const names = flow.steps.map(({ name }) => name);
  // Those of the last hour may still go on: they say nothing of a drop. A short period has nobody else, so some before it are read too.
  const goesOn = Math.min(flow.within ? milliseconds(flow.within) : 60 * MINUTE, DAY);
  const early = Math.max(0, Math.ceil((2 * goesOn - (to - start)) / step));
  // A week, so that a Sunday is not compared with a Monday. As long as the period when that is longer.
  const back = Math.max(7 * DAY, to - start);
  const pastStep = back > 8 * DAY ? DAY : 60 * MINUTE;
  const counted = async (from: number, to: number, step: number) => {
    const rows = await followed<{ at: number; reached: string; n: number }>(() => howMany(key, where, step, boundsOf(project, { env, from, to }, by)));
    return new Map(names.map((name) => [name, new Map(rows.flatMap(({ at, reached, n }) => (reached === name ? [[at, n] as const] : [])))]));
  };
  const [now, past] = await Promise.all([counted(start - early * step, to, step), counted(start - back, start, pastStep)]);

  /** How many went as far as each step and no further. */
  const whole = names.map((name) => Array.from({ length: early + count }, (_, i) => now.get(name)!.get(start + (i - early) * step) ?? 0));
  const far = whole.map((values) => values.slice(early));
  const lasts = far.map(sumOf);
  const shares = (all: readonly number[]) => all.map((n, i) => { const from = all[beforeThis(flow.steps, i)]; return i && from ? n / from : null; });

  const earlier = reachedOf(names.map((name) => sumOf([...past.get(name)!.values()])));
  /** Since when somebody comes: a flow of yesterday has no week behind it. */
  const first = Math.min(start, ...[...past.values()].flatMap((at) => [...at.keys()]));
  const known = first < start && earlier[0]! >= FEWEST;
  const usual = known ? shares(earlier) : names.map(() => null);
  // What is wrong now: the newest of those that had their time, as many as it takes to be sure. A good morning must not hide it.
  const sure = Math.max(0, early + Math.floor((to - goesOn - start) / step));
  const lately = (i: number) => {
    const from = beforeThis(flow.steps, i);
    let [came, of] = [0, 0];
    for (let at = sure - 1; at >= 0 && of < ENOUGH; at--) { const there = reachedOf(whole.map((values) => values[at]!)); came += there[i]!; of += there[from]!; }
    return [came, of] as const;
  };
  // Over a month nothing may be known from before it: then all of it says what is usual.
  const held = known ? usual : shares(reachedOf(whole.map((values) => sumOf(values.slice(0, sure)))));
  const drops = flow.steps.map((one, i) => i > 0 && !one.optional && held[i] !== null && isDrop(...lately(i), held[i]!));
  const scale = (to - start) / Math.max(pastStep, start - first);
  const each = Array.from({ length: count }, (_, at) => reachedOf(far.map((values) => values[at]!)));
  return { start, step, far, passed: names.map((_, i) => each.map((there) => there[i]!)), reached: reachedOf(lasts), done: lasts.at(-1)!, shares, usual, drops, before: known ? { through: earlier.at(-1)! / earlier[0]!, began: earlier[0]! * scale, done: earlier.at(-1)! * scale } : null };
}

export const visitFlows = (input: ScopeInput, by: Actor): Promise<VisitFlow[]> =>
  Promise.all(flowsHere().map(async ([key, flow]) => {
    const { reached, done, drops, passed, start, step } = await comings(key, flow, input, by);
    const drop = flow.steps[drops.indexOf(true)];
    return { ...headOf(key, flow), began: reached[0]!, done, clock: { start, step }, steps: flow.steps.flatMap((step, i) => (step.optional ? [] : [{ name: step.name, label: labelOf(step), reached: reached[i]!, key: step.on.key, passed: passed[i]! }])), drop: drop ? labelOf(drop) : null };
  }));

export async function visitFile(input: ScopeInput & { id: string }, by: Actor): Promise<VisitFile> {
  const [key, flow] = flowsHere().find(([key]) => key === `flow:${input.id}`)!;
  const project = projectHere() ?? DEFAULT_PROJECT;
  const { env, to } = input;
  const { start, step } = clockOf(input, BARS);
  const now = boundsOf(project, { env, from: start, to }, by);
  const of = <T extends object>(more: T) => ({ from: key, measure: "count", ...more }) as AskJson;
  const last = { reached: flow.steps.at(-1)!.name };
  const [{ far, passed, reached: came, done: finished, shares, usual, drops, before }, middle, middles, went, optional] = await Promise.all([
    comings(key, flow, input, by),
    asked("one", of({ measure: { p50: "duration" }, where: [last] }), now),
    asked("time", of({ measure: { p50: "duration" }, where: [last], over: `${step / MINUTE}m` }), now),
    flow.follow === "visit" ? asked("groups", of({ by: ["reached", "next", "why"], top: 500 }), now) : null,
    Promise.all(flow.steps.map(async (one) => (one.optional ? ((await asked("one", of({ where: [{ [`at.${one.name}`]: { above: 0 } }] }), now))?.value ?? 0) : null))),
  ]);
  const reached = came.map((n, i) => optional[i] ?? n);

  const found = went?.groups ?? [];
  const keys = [...new Set(found.flatMap(({ by }) => (by.next === null || by.next === "closed" || by.next === "here" ? [] : [String(by.next)])))];
  const words = new Map([...(await catalog(env, { keys })).things.map(({ key, label }) => [key, label] as const), ...flow.steps.filter(({ on: { only }, where }) => !only && !where).map((one) => [one.on.key, labelOf(one)] as const)]);
  const dropped = drops.indexOf(true);
  const [behind, ...failed] = await Promise.all([dropped < 0 ? undefined : brokeAt(input, flow.steps[dropped]!.on.key), ...keys.filter((one) => !one.startsWith("page:")).map(async (one) => ({ one, ...(await brokeAt(input, one)) }))]);
  const calledAt = new Map(failed.map(({ one, called }) => [one, called]));
  const leftAt = (name: string) => {
    const ways = found.filter(({ by }) => by.reached === name && by.next !== null && by.next !== "here").map(({ by, value }) => {
      const next = String(by.next);
      const failed = next !== "closed" && !next.startsWith("page:");
      return { key: next, label: next === "closed" ? "Closed" : (failed ? calledAt.get(next) : undefined) ?? words.get(next) ?? next.slice(next.indexOf(":") + 1), why: failed ? String(by.why ?? "") : "", count: value ?? 0, failed };
    }).toSorted((a, b) => b.count - a.count);
    const others = ways.slice(MOST_WAYS).reduce((sum, { count }) => sum + count, 0);
    return others ? [...ways.slice(0, MOST_WAYS), { key: "others", label: "Others", why: "", count: others, failed: false }] : ways;
  };

  const full = Math.max(1, Math.floor((to - start) / step));
  const began = far[0]!.map((_, i) => far.reduce((sum, values) => sum + values[i]!, 0)).slice(0, full);
  const done = far.at(-1)!.slice(0, full);
  const tookAt = new Map(middles?.series[0]?.points.map(({ at, value }) => [at, value]));
  return {
    ...headOf(key, flow), now: to, began: came[0]!, done: finished, took: middle?.value ?? null,
    steps: flow.steps.map((one, i) => ({ name: one.name, label: labelOf(one), key: one.on.key, optional: one.optional ?? false, reached: reached[i]!, passed: passed[i]!, share: shares(reached)[i]!, usual: usual[i]!, drop: drops[i]!, here: found.find(({ by }) => by.reached === one.name && by.next === "here")?.value ?? 0, left: i < flow.steps.length - 1 ? leftAt(one.name) : [] })),
    usual: before,
    clock: { start, step }, series: { began, done, through: began.map((n, i) => (n ? done[i]! / n : null)), took: began.map((_, i) => tookAt.get(start + i * step) ?? null) },
    issue: behind?.issue ?? null, code: await codeOf({ file: definitionsOf(project).places[`flows/${input.id}`] ?? "", id: input.id }, env),
  };
}

/** The step one comes from: the last one before it that nobody may leave out. */
function beforeThis(steps: readonly AppStepJson[], i: number) {
  for (let at = i - 1; at > 0; at--) if (!steps[at]!.optional) return at;
  return 0;
}
/** A third fewer than usual, and more than chance would do. */
function isDrop(came: number, of: number, usual: number) {
  if (of < FEWEST) return false;
  const share = came / of;
  return share < usual * 0.67 && (usual - share) / Math.sqrt((usual * (1 - usual)) / of || 1e-9) > 4;
}

/** What a route or a job is called where it failed, and the issue most of its failures are of. */
async function brokeAt(input: ScopeInput, key: string): Promise<{ called?: string; issue?: string }> {
  const [is, id] = [key.slice(0, key.indexOf(":")), key.slice(key.indexOf(":") + 1)];
  if (is !== "route" && is !== "job") return {};
  const scope = scopeOf(input);
  const mine = is === "job" ? "Kind = 'task' AND TaskKind = {id:String}" : "Kind = 'request' AND (LogAttributes['route.name'] = {id:String} OR concat(Method, ' ', Route) = {id:String} OR Route = {id:String})";
  const [row] = await query<{ called: string; issue: string }>(`SELECT any(${is === "job" ? "toString(TaskKind)" : "concat(Method, ' ', Route)"}) AS called, topKIf(1)(${issueSql(scope.env)}, Fingerprint != '')[1] AS issue FROM logs WHERE ${where(scope)} AND ${mine} AND (Outcome = 'failed' OR Status >= 500)`, { params: { ...scopeParams(scope), id } });
  return { ...(row?.called && { called: row.called }), ...(row?.issue && readable().query("SELECT 1 FROM issues WHERE fingerprint = ?").get(row.issue) !== null && { issue: row.issue }) };
}
