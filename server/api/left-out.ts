import { allow, visit } from "../access/door.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { FAILS, type Leavable, type LeaveOut, patternFor, problemOf, ruleId } from "../lib/left-out.ts";
import { query } from "../lib/clickhouse.ts";
import { audit } from "../state/audit.ts";
import { leaveOutRules, leftOutCounts, saveLeaveOut } from "../state/left-out.ts";
import { type Actor, HttpError } from "./http.ts";
import { projectHere } from "./place.ts";

const here = () => projectHere() ?? DEFAULT_PROJECT;

/** What this project does not keep, and how many events that was. Rules that were removed are still in the total. */
export function leftOut() {
  const project = here();
  const counts = leftOutCounts(project);
  const rules = leaveOutRules(project).map((rule) => ({ ...rule, id: ruleId(rule), ...(counts[ruleId(rule)] ?? { n: 0, since: null, last: null }) }));
  const all = Object.values(counts);
  return { rules, total: all.reduce((sum, { n }) => sum + n, 0), since: all.length ? Math.min(...all.map(({ since }) => since)) : null };
}

const DAY = "Environment = {env:String}";
const LAST_DAY = "now() - INTERVAL 1 DAY";
const ROUTE = "if(Route != '', Route, replaceRegexpOne(LogAttributes['path'], '[?#].*$', ''))";
/** Where each kind is stored, and what it goes by there. */
const STORED: Record<Leavable, { from: string; names: string[]; stays: string }> = {
  request: { from: `logs WHERE ${DAY} AND Timestamp > ${LAST_DAY} AND Kind = 'request'`, names: [`concat(Method, ' ', ${ROUTE})`, ROUTE], stays: FAILS.line },
  line: { from: `logs WHERE ${DAY} AND Timestamp > ${LAST_DAY} AND Kind NOT IN ('request', 'task') AND LogAttributes['task.id'] = ''`, names: ["Body"], stays: FAILS.line },
  span: { from: `spans WHERE ${DAY} AND Timestamp > ${LAST_DAY} AND SpanAttributes['task.id'] = '' AND NOT has(EventsName, 'task.recorded')`, names: ["SpanName"], stays: FAILS.span },
  metric: { from: `(SELECT Environment, TimeUnix, MetricName FROM metrics_gauge UNION ALL SELECT Environment, TimeUnix, MetricName FROM metrics_sum UNION ALL SELECT Environment, TimeUnix, MetricName FROM metrics_histogram) WHERE ${DAY} AND TimeUnix > ${LAST_DAY}`, names: ["MetricName"], stays: "false" },
};
const SHOWN = 4;
const asParam = (name: string) => `(?i)${patternFor(name)}`;

/**
 * What a rule would have left out of the last day: how many, of how many, which ones, and how many stay because they
 * failed. What a rule as strict decides already (`under`) is not its doing.
 */
export async function leaveOutPreview({ env, rule }: { env: string; rule: LeaveOut }) {
  const rules = leaveOutRules(here());
  const nothing = { all: 0, goes: 0, failed: 0, under: 0, names: [] as { name: string; n: number }[] };
  const problem = problemOf(rule, rules);
  if (problem) return { problem, ...nothing };
  const { from, names, stays } = STORED[rule.kind];
  const stricter = rules.filter(({ kind, keep }) => kind === rule.kind && keep <= rule.keep).map(({ name }) => asParam(name));
  const params = { env, pattern: asParam(rule.name), ...Object.fromEntries(stricter.map((pattern, i) => [`rule${i}`, pattern])) };
  const matches = (param: string) => `(${names.map((name) => `match(${name}, {${param}:String})`).join(" OR ")})`;
  const isIt = matches("pattern");
  const isUnder = stricter.map((_, i) => matches(`rule${i}`)).join(" OR ") || "false";
  const goes = `${isIt} AND NOT ${stays} AND NOT (${isUnder})`;
  const [[sum], groups] = await Promise.all([
    query<{ total: number; goes: number; failed: number; under: number }>(`SELECT count() AS total, countIf(${goes}) AS goes, countIf(${isIt} AND ${stays}) AS failed, countIf(${isIt} AND NOT ${stays} AND (${isUnder})) AS under FROM ${from}`, { params }),
    query<{ name: string; n: number }>(`SELECT ${names[0]} AS name, count() AS n FROM ${from} AND ${goes} GROUP BY name ORDER BY n DESC, name LIMIT ${SHOWN}`, { params }),
  ]);
  const gone = (n: number) => Math.round((n * (100 - rule.keep)) / 100);
  return { problem: null, all: Number(sum?.total ?? 0), goes: gone(Number(sum?.goes ?? 0)), failed: Number(sum?.failed ?? 0), under: Number(sum?.under ?? 0), names: groups.map(({ name, n }) => ({ name, n: gone(Number(n)) })) };
}
export type LeaveOutPreview = Awaited<ReturnType<typeof leaveOutPreview>>;

const PART = (keep: number) => (keep ? `keep ${keep}%` : "keep none");
const inWords = (rules: readonly LeaveOut[]) => rules.map((rule) => `${ruleId(rule)}, ${PART(rule.keep)}`).join("; ");
function save(rules: readonly LeaveOut[], actor: Actor, what: string) {
  const project = visit(actor.access, "project:manage", projectHere());
  allow(actor.access, "project:manage", { project });
  const before = leaveOutRules(project);
  saveLeaveOut(project, rules);
  audit(actor, what, { permission: "project:manage", at: { project }, changes: { rules: { before: inWords(before), after: inWords(rules) } } });
  return leftOut();
}
/** Only what arrives from now on goes. What is stored already stays as long as it always would. */
export function addLeaveOut(rule: LeaveOut, actor: Actor) {
  const rules = leaveOutRules(here());
  const problem = problemOf(rule, rules);
  if (problem) throw new HttpError(400, problem);
  return save([...rules, { ...rule, name: rule.name.trim() }], actor, "Left out some events");
}
export function removeLeaveOut({ id }: { id: string }, actor: Actor) {
  return save(leaveOutRules(here()).filter((rule) => ruleId(rule) !== id), actor, "Keeps events again");
}
