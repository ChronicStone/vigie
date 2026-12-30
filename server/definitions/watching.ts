import { type AlertJson, type AskJson, type ClockJson, type ConditionJson, type Data, type Duration, type Labels, type ManifestJson, type MonitorJson, type OtherJson, type OtherOnJson, type ProbeJson, type ScheduleJson, type SelectionJson, type ThanJson, type Value } from "../../sdk/json/index.ts";
import { type AlertRule, type AlertWhen } from "../../sdk/v1.ts";
import { vocabularyOf } from "./flow-lines.ts";
import { type Bounds } from "../query/bounds.ts";
import { answer } from "../query/index.ts";
import { lookBack } from "../query/journey.ts";
import { withItsMetric } from "../query/metric-names.ts";
import { milliseconds } from "../query/time.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { kindOfField, peopleNow } from "../access/personal.ts";
import { nowReading } from "../access/reading.ts";
import { query } from "../lib/clickhouse.ts";
import { halvesOf, narrowed, otherOf } from "../lib/two.ts";
import { definitionsOf, isPrivateUrlTrusted, projectsWithDefinitions } from "./store.ts";
import { sameAddress } from "../lib/checked-url.ts";
import { TOO_FAST } from "../answers/would-fire.ts";
import { SILENT } from "../state/addresses.ts";
import { addressesIn, isDown, type Understood } from "./understood.ts";

/** What the alerts of applied definitions look at. The question travels with the alert, so it keeps its meaning. */
export type Watched = Extract<AlertWhen, { source: "question" | "late" | "budget" }>;
export const isWatched = (when: AlertWhen): when is Watched => ["question", "late", "budget"].includes(when.source);

/** It speaks when the number is too low. */
export const isUnder = ({ below, sigma = 0 }: Pick<AlertRule, "below" | "sigma">) => below !== undefined || sigma < 0;

type CodeAlert = { id: string; project: string; name: string; family: string; rule: AlertRule };
const seconds = (duration: Duration) => `${Math.max(1, Math.round(milliseconds(duration) / 1000))}s`;
const words = (id: string) => id.split("/").at(-1)!.replace(/[-_.]+/g, " ").replace(/^./, (letter) => letter.toUpperCase());
const SIGMA = { "a little": 2, clearly: 3, very: 5 };

/** Every alert that applied definitions ask for, in every project. */
export const appliedAlerts = (): CodeAlert[] => projectsWithDefinitions().flatMap((project) => alertsOf(project, definitionsOf(project).manifest));

export function alertsOf(project: string, { monitors, schedules, jobs, routes, alerts = {} }: Pick<ManifestJson, "monitors" | "schedules" | "jobs" | "routes"> & Partial<Pick<Understood, "alerts">>): CodeAlert[] {
  // An id names one alert on the whole server.
  const idOf = (id: string) => (project === DEFAULT_PROJECT ? id : `${project}:${id}`);
  // How long one takes at most, when somebody is to be told. One slow run is chance: half of them are not.
  const slow = (kind: "jobs" | "routes", known: ManifestJson["jobs"], from: "tasks" | "requests", which: (name: string) => Record<string, string>) =>
    Object.entries(known).flatMap(([name, { within, notify }]): CodeAlert[] => {
      if (!within || !notify) return [];
      const rule = ruleOf({ watch: { from, where: [which(name)], measure: { p50: "duration" } }, when: { above: milliseconds(within), within: "15m", atLeast: 5 }, notify, say: `Half of them take longer than ${within}` });
      return [{ id: idOf(`${kind}/${name}`), project, name: `${name} is slow`, family: "Definitions", rule }];
    });
  const addresses = addressesIn(alerts);
  return [
    ...Object.entries(alerts).map(([id, alert]) => ({ id: idOf(id), project, name: alert.label ?? words(id), family: "Definitions", rule: isDown(alert) ? ruleOfAddress(project, alert, addresses.get(alert.on.key)!.id) : ruleOfAlert(alert) })),
    ...Object.entries(monitors).map(([id, monitor]) => ({ id: idOf(id), project, name: monitor.title ?? words(id), family: "Definitions", rule: ruleOf(monitor) })),
    ...Object.entries(schedules).map(([id, schedule]) => ({ id: idOf(id), project, name: schedule.title ?? words(id), family: "Schedules", rule: ruleOfSchedule(schedule) })),
    ...slow("jobs", jobs, "tasks", (kind) => ({ kind })),
    ...slow("routes", routes, "requests", (route) => ({ [route.includes("/") ? "route" : "routeName"]: route })),
  ];
}

/** The addresses that applied definitions ask to check. */
export const appliedProbes = () =>
  projectsWithDefinitions().flatMap((project) => Object.entries(definitionsOf(project).manifest.probes).map(([id, { url, title, expect, every }]) => ({ id: project === DEFAULT_PROJECT ? id : `${project}:${id}`, project, name: (title ?? words(id)).replace(SILENT, ""), url, allowPrivate: isPrivateUrlTrusted(project, url), ...answerOf(expect, every) })));
/** What a good answer is, as it is kept with an address. */
const answerOf = (expect: ProbeJson["expect"], every: Duration) => ({ expect: expect?.status, good: { ...(expect?.within && { within: milliseconds(expect.within) }), ...(expect?.body && { contains: expect.body }), ...(expect?.certificate && { certificate: expect.certificate }), ...(milliseconds(every) > 60_000 && { every: Math.round(milliseconds(every) / 60_000) }) } });

function ruleOf({ watch, when, for: hold, notify, quiet, say }: MonitorJson): AlertRule {
  const { over: _, ...ask } = watch;
  const shared = { ...(hold && { for: seconds(hold) }), ...(notify && { notify }), ...(quiet && { quiet }), condition: say ?? conditionOf(when) };
  if ("keep" in when) return { when: { source: "budget", ask, keep: when.keep }, above: 100, window: seconds(when.over), unit: "% of its budget", ...shared };
  const question = { source: "question" as const, ask, ...("atLeast" in when && when.atLeast && { atLeast: when.atLeast }), ...("below" in when && { below: true as const }) };
  const window = seconds(when.within);
  const unit = unitOf(ask);
  if ("unusual" in when) return { when: question, sigma: SIGMA[when.unusual], window, ...unit, ...shared };
  return { when: question, ...("above" in when ? { above: when.above } : { below: when.below }), window, ...unit, ...shared };
}
/** The same as a page makes: two minutes without a good answer. `asked`: the name its checks are kept under. */
function ruleOfAddress(project: string, { on: { key, check: { every, ...expect } = { every: "1m" } }, notify, for: hold, quiet }: AlertJson, asked: string): AlertRule {
  const { good: { every: minutes, ...rest }, expect: status } = answerOf(expect, every);
  const good = { ...(status && { status }), ...rest };
  // Checked for whoever applied it, and at each call.
  return { when: { source: "address", url: sameAddress(key.slice("address:".length)), monitor: project === DEFAULT_PROJECT ? asked : `${project}:${asked}`, ...(minutes && { every: minutes }), ...(Object.keys(good).length > 0 && { good }) }, above: 2, unit: "min", window: "1m", ...(hold && { for: seconds(hold) }), ...(notify && { notify }), ...(quiet && { quiet }) };
}
/** The question an alert asks: what it is on, and only those it says. */
export const askOf = ({ on: { key, only }, where, measure, by, per, when, dividedBy, percent, minus }: AlertJson): AskJson => {
  const other = ({ on, where, measure }: OtherOnJson): OtherJson => { const narrowed = [on.only, where].filter((each) => each !== undefined); return { from: on.key, ...(narrowed.length && { where: narrowed }), measure }; };
  // The others are those of the same thing that this last condition leaves out: it is there even when it is empty.
  const narrowed = [only, where ?? ("than" in when && typeof when.than === "object" ? {} : undefined)].filter((each) => each !== undefined);
  return { from: key, ...(narrowed.length && { where: narrowed }), measure, ...(by && { by }), ...(per && { per: per === "job" ? "task" as const : per }), ...(dividedBy && { dividedBy: other(dividedBy) }), ...(percent && { percent }), ...(minus && { minus: other(minus) }) };
};
function ruleOfAlert(alert: AlertJson): AlertRule {
  const { when, over, atLeast, for: hold, notify, quiet } = alert;
  const ask = askOf(alert);
  const shared = { window: seconds(over), ...(hold && { for: seconds(hold) }), ...(notify && { notify }), ...(quiet && { quiet }), condition: sentenceOf(alert) };
  if ("keep" in when) return { when: { source: "budget", ask, keep: when.keep }, above: 100, unit: "% of its budget", ...shared };
  const [limit, under] = "above" in when ? [when.above, false] : [when.below, true];
  const question = { source: "question" as const, ask, ...(atLeast && { atLeast }), ...(under && { below: true as const }), ...(when.than && { than: when.than }) };
  // Far from its own last seven days, on the side that was said.
  if (limit === "usual") return { when: question, sigma: under ? -SIGMA.clearly : SIGMA.clearly, ...unitOf(ask), ...shared };
  // "20% below yesterday" is a change of less than -20.
  return { when: question, ...(under ? { below: when.than ? -limit : limit } : { above: limit }), ...(when.than ? { unit: "%" } : unitOf(ask)), ...shared };
}
const THAN: Record<Extract<ThanJson, string>, string> = { "last hour": "the hour before", yesterday: "yesterday", "last week": "last week", "last release": "the last release" };
/** "Above 2000 in 10m", "25% above yesterday in 1h". */
export function sentenceOf({ when, over }: Pick<AlertJson, "when" | "over">) {
  if ("keep" in when) return `Keep ${when.keep}% over ${over}`;
  const [limit, side] = "above" in when ? [when.above, "above"] : [when.below, "below"];
  if (limit === "usual") return `Far ${side} usual in ${over}`;
  return when.than ? `${limit}% ${side} ${typeof when.than === "string" ? THAN[when.than] : "the others"} in ${over}` : `${words(side)} ${limit} in ${over}`;
}

/** A share is a percentage, and what is called a duration is in milliseconds. Anything else is just a number. */
function unitOf(ask: AskJson): { unit?: string } {
  if (ask.percent) return { unit: "%" };
  const [unit, by] = halvesOf(ask).map(({ from, measure }) => inUnits(measure, from));
  // Time for each request is still a time. Time of a time is a plain number.
  return ask.dividedBy && by?.unit ? {} : unit!;
}
/** What a metric is read as by the unit of its limit, and how a queue stands. */
const READ: Readonly<Record<string, string>> = { time: "ms", size: "MB", percent: "%" };
const inUnits = (measure: MonitorJson["watch"]["measure"], from: string): { unit?: string } => (typeof measure === "string" ? {} : "share" in measure ? { unit: "%" } : from.startsWith("metric:") ? ((unit) => (unit ? { unit } : {}))(READ[String(Object.values(measure)[0])]) : from === "all:queues" && Object.values(measure)[0] === "oldest" ? { unit: "ms" } : Object.values(measure).some((field) => field === "duration" || field === "waited" || field === "took") ? { unit: "ms" } : {});
const ruleOfSchedule = ({ runs, clock, late, notify }: ScheduleJson): AlertRule => ({ when: { source: "late", runs, clock }, above: milliseconds(late) / 60_000, window: "3600s", unit: "min late", ...(notify && { notify }), condition: `Expected ${clockOf(clock)}, and told after ${late}` });

/** "Above 5 in 10m". */
export const conditionOf = (when: ConditionJson) =>
  "keep" in when ? `Keep ${when.keep}% over ${when.over}` : "unusual" in when ? `${words(when.unusual)} above usual in ${when.within}` : "above" in when ? `Above ${when.above} in ${when.within}` : `Below ${when.below} in ${when.within}`;
export const clockOf = (clock: ClockJson) => ("every" in clock ? `every ${clock.every}` : `at ${clock.at}${clock.on ? ` on ${clock.on.join(", ")}` : clock.monthDay ? ` on day ${clock.monthDay} of the month` : ""}${clock.timezone ? ` (${clock.timezone})` : ""}`);

// ── What it measures ─────────────────────────────────────────────────────────────────────────────────────────────────

const BACK = { "last hour": 3_600_000, yesterday: 24 * 3_600_000, "last week": 7 * 24 * 3_600_000 };
type Point = { t: number; v: number };
/**
 * What the names in the question mean, and who sees what. For an alert in use, what is applied and everything: a person
 * decided what is watched, and its number names nobody (`groupsPast` says what may be named, and to whom). One that is being tried obeys whoever tries it.
 */
type Tried = Pick<Bounds, "vocabulary" | "sees" | "kept" | "heard">;
type Looking = Tried & { env: string; from: number; to: number };
/** An order that is stuck began long before the last five minutes: those that are still on their way are looked for from there. */
function underWay(all: readonly Understood["journeys"][string][], from: number) {
  const journeys = all.filter(({ follow }) => typeof follow !== "string");
  if (!journeys.length) return {};
  return { since: from - Math.max(...journeys.map(({ steps }) => lookBack(steps))) };
}
const boundsFor = ({ vocabulary, sees, kept, heard, env, from, to }: Looking, asked: Parameters<typeof withItsMetric>[1]): Bounds => ({
  vocabulary: withItsMetric(vocabulary, asked),
  environment: env,
  time: { from, to, now: Math.max(to, Date.now()), ...underWay([asked.from, otherOf(asked)?.from].flatMap((name) => vocabulary.journeys?.[name ?? ""] ?? []), from) },
  reads: nowReading(),
  sees,
  kept,
  ...(heard && { heard }),
});
/** The project whose alert this is: an alert is always checked within its own. */
export const inUse = (): Tried => {
  const what = nowReading();
  return { vocabulary: vocabularyOf(typeof what === "string" ? DEFAULT_PROJECT : what.project.id), sees: { people: "shown", sql: true }, kept: true };
};

/** The value of an alert over the last `window`. Null when nothing was measured, which is neither good nor bad news. */
export const valueNow = async (...asked: Parameters<typeof measuredNow>) => (await measuredNow(...asked)).value;
/** What a check found beside its value, for a page to say it as people do. */
export type Seen = {
  /** The share that was kept, of how much, and how many times too fast it goes in the last hour. */
  kept?: number; goal?: number; speed?: number;
  /** When the job last ran. */
  last?: number;
  /** How many of them the request that has the most made, and how many it may. */
  most?: number; atMost?: number; noun?: string;
};
/** The same, with how many events were measured: under `atLeast` there is no value, and it is not that nothing came. */
export async function measuredNow(when: Watched, windowMs: number, env: string, now = Date.now(), tried: Tried = inUse()): Promise<{ value: number | null; most: number; seen?: Seen }> {
  if (when.source === "late") {
    const last = await lastRunOf(when, { ...tried, env, from: now, to: now });
    return last === null ? { value: null, most: 0 } : { value: minutesLate(when.clock, last, now), most: 0, seen: { last } };
  }
  if (when.source === "budget") return { ...(await spentAt(when, windowMs, { ...tried, env, from: now - windowMs, to: now })), most: 0 };
  const data = await dataAt(when, windowMs, { ...tried, env, at: now });
  return data ? { value: worst(data, when), most: Math.max(0, ...groupsOf(data).map(({ of }) => of)) } : { value: null, most: 0 };
}
/** It says 0 when nothing came. A share or a duration needs something to be measured on: over nothing it has no value. */
export const saysZero = (when: AlertWhen): boolean =>
  when.source === "question" ? !when.ask.dividedBy && halvesOf(when.ask).every(({ measure = "count" }) => measure === "count" || "uniq" in measure || "sum" in measure) : ["absence", "log-count", "new-error", "sql"].includes(when.source);
/**
 * A count under a limit, group by group: one that sends nothing is in no answer, so it would stay quiet as they die. Nobody can
 * tell one that went silent from one that is gone: a release, a machine, a route that was removed. So it is not taken.
 */
export function groupsGoSilent({ isUnder, ask: { by, dividedBy, minus, measure } }: { isUnder: boolean; ask: AskJson }): { says: string; fix: string } | null {
  if (!isUnder || !by?.length || !saysZero({ source: "question", ask: { from: "", measure, ...(dividedBy && { dividedBy }), ...(minus && { minus }) } })) return null;
  return { says: `Counted by ${by.join(" and ")}, one that sends nothing is not in the count, so this would stay quiet when one goes silent.`, fix: `Write one alert for each that must be heard: with Only on its page, or \`where: { ${by[0]}: "..." }\` in code.` };
}

/** A stretch of time Vigie must have heard. `began`: the environment too was there before it. */
export type Needed = { from: number; to: number; began?: true };
/** A share is measured on what was heard, and says enough after this long. */
const ENOUGH = 5 * 60_000;
/**
 * What must have been heard for an alert to say this, whatever it watches. Nothing, when what came is enough: ten errors
 * are more than five, however many were missed. What is missed makes a count too low, a job late, and yesterday too quiet.
 */
export function neededFor(rule: AlertRule, windowMs: number, { breached, firing }: { breached: boolean; firing: boolean }, now: number): Needed[] {
  const { when, above = 0 } = rule;
  if (when.source === "late") return breached ? [{ from: "every" in when.clock ? now - milliseconds(when.clock.every) - above * 60_000 : lastTimeAt(when.clock, now) - EARLY, to: now }] : [];
  // Vigie asks the address itself: it must have done so all along.
  if (when.source === "address") return breached ? [{ from: now - (above + 1) * 60_000, to: now }] : [];
  const back = breached && when.source === "question" && typeof when.than === "string" && when.than !== "last release" ? BACK[when.than] : 0;
  const before = back ? [{ from: now - back - windowMs, to: now - back }] : [];
  const whole = { from: now - windowMs, to: now };
  if (!saysZero(when)) return breached === firing ? [] : [{ from: Math.max(whole.from, now - ENOUGH), to: now }, ...before];
  return isUnder(rule) ? (breached ? [{ ...whole, began: true }, ...before] : []) : breached ? before : firing ? [whole] : [];
}
/** When the last event came of those a question is about, in the last month. */
export const lastOf = ({ from, where }: Pick<AskJson, "from" | "where">, env: string, now = Date.now()) => lastRun({ from, ...(where && { where }) }, { ...inUse(), env, from: now - 30 * DAY, to: now });
/** How many events it waits for before it judges, when that is more than one. */
export const waitsFor = (when: AlertWhen): number | null => (when.source === "question" && (when.atLeast ?? 0) > 1 ? when.atLeast! : null);

type Question = Extract<Watched, { source: "question" }>;
/** What the question says of one window. Undefined when nothing was measured. */
async function dataAt(when: Question, windowMs: number, { at, ...looking }: Tried & { env: string; at: number }): Promise<Data | undefined> {
  const told = async (ask: AskJson, to: number) => {
    const answered = await answer(ask, boundsFor({ ...looking, from: to - windowMs, to }, ask));
    if (answered.state === "failed") throw new Error(answered.problem.says);
    return answered.state === "measured" ? answered.data : undefined;
  };
  const { ask, than, atLeast = 1 } = when;
  if (!than) return told(ask, at);
  const compared = await comparedAt(ask, than, looking.env, at);
  if (!compared) return undefined;
  const [now, before] = await Promise.all([told(compared.now, at), told(compared.before.ask, compared.before.at)]);
  if (!now || !before) return undefined;
  const was = new Map(groupsOf(before).map((group) => [nameOfGroup(group), group]));
  const change = <G extends Group>(group: G): G => { const then = was.get(nameOfGroup(group)); return { ...group, value: more(group.value, then && then.of >= atLeast ? then.value : null) }; };
  return now.shape === "groups" ? { ...now, groups: now.groups.map(change) } : now.shape === "one" ? ((changed) => (changed.value === null ? undefined : { ...now, value: changed.value }))(change(now)) : undefined;
}
const nameOfGroup = (group: Group & { by?: Labels }) => JSON.stringify(Object.values(group.by ?? {}));
/** How many percent more than before. More than nothing is no percentage. */
const more = (now: Value, before: Value) => (now === null || !before ? null : (now / before - 1) * 100);

/** The two questions behind a comparison, and when the second is asked. */
async function comparedAt(ask: AskJson, than: ThanJson, env: string, at: number): Promise<{ now: AskJson; before: { ask: AskJson; at: number } } | undefined> {
  if (typeof than === "object") return { now: ask, before: { ask: { ...ask, where: [...(ask.where ?? []).slice(0, -1), than.others] }, at } };
  if (than !== "last release") return { now: ask, before: { ask, at: at - BACK[than] } };
  const latest = await lastRelease(env, at);
  // The same length of time, just before it came.
  return latest && { now: narrowed(ask, [{ release: latest.version }]), before: { ask, at: latest.since } };
}
const released = new Map<string, { asked: number; found: Promise<{ version: string; since: number } | undefined> }>();
/** The newest version that was heard, when there was one before it. Looked for every ten minutes at most: alerts are checked every minute. */
function lastRelease(env: string, at: number) {
  const what = nowReading();
  const key = `${typeof what === "string" ? what : what.project.id} ${env}`;
  const known = released.get(key);
  if (known && at >= known.asked && at - known.asked < 600_000) return known.found;
  const found = query<{ version: string; since: number }>("SELECT toString(ServiceVersion) AS version, toUnixTimestamp(min(Timestamp)) * 1000 AS since FROM logs WHERE Environment = {env:String} AND ServiceVersion != '' AND Timestamp >= fromUnixTimestamp64Milli({from:Int64}) AND Timestamp <= fromUnixTimestamp64Milli({at:Int64}) GROUP BY version ORDER BY since DESC LIMIT 2", { params: { env, at, from: at - 14 * BACK.yesterday } }).then(([latest, before]) => (before ? latest : undefined));
  released.set(key, { asked: at, found });
  found.catch(() => released.delete(key));
  return found;
}

type Group = { value: Value; of: number; by?: Labels };
const groupsOf = (data: Data): readonly Group[] => (data.shape === "groups" ? data.groups : data.shape === "one" ? [data] : []);
/** Another question about the same things, for a page that says what stood around an alert. What Vigie sees, so its answer is counts, never who. */
export async function askedOver(ask: AskJson, { from, to }: { from: number; to: number }, env: string): Promise<readonly Group[]> {
  const answered = await answer(ask, boundsFor({ ...inUse(), env, from, to }, ask));
  return answered.state === "measured" ? groupsOf(answered.data) : [];
}

/** With `by`, an alert speaks for the group that is furthest past its line. */
function worst(data: Data, { below, atLeast = 0 }: Extract<Watched, { source: "question" }>): number | null {
  const groups = groupsOf(data);
  const values = groups.flatMap(({ value, of }) => (value === null || of < atLeast ? [] : [value]));
  if (!values.length) return null;
  return below ? Math.min(...values) : Math.max(...values);
}

/** The label of a group that is about someone, for those who are told and may not know who. */
const SOMEONE = "\u0000";
/** One group past the line, and how many were measured in it. */
export type PastGroup = { by: Labels; name: string; value: number; counted: number };
export type Past = { of: string[]; total: number; /** There are more groups than one question answers with. */ more: boolean; rows: PastGroup[] };
/**
 * The groups past the line at a moment, the furthest first. Null when the alert does not ask group by group, or when
 * whoever reads may not ask its question. Told to a channel, a group that is a person or a customer has no name.
 */
export async function groupsPast(when: AlertWhen, { line, windowMs, env, at, told }: { line: number; windowMs: number; env: string; at: number; told?: true }): Promise<Past | null> {
  if (when.source !== "question" || !when.ask.by?.length) return null;
  const sees: Bounds["sees"] = told ? { people: () => SOMEONE, sql: false } : peopleNow(env);
  const { ask } = when;
  const used = inUse();
  const data = await dataAt(when, windowMs, { ...used, sees, env, at }).catch(() => undefined);
  if (data?.shape !== "groups") return null;
  const past = data.groups
    .flatMap(({ by, value, of }) => (value !== null && of >= (when.atLeast ?? 0) && (when.below ? value < line : value > line) ? [{ by, value, counted: of, name: nameOf(by) }] : []))
    .toSorted((a, b) => (when.below ? a.value - b.value : b.value - a.value) || (a.name < b.name ? -1 : 1));
  return { of: ask.by!.map((field) => groupOf(field, ask.from, used.vocabulary)), total: past.length, more: data.more, rows: past };
}
/** What the groups are, in one word a page knows. A field of a signal that holds a customer or a person is one: `field.id("workspace.accountId")`. */
const groupOf = (field: string, from: string, { signals, old }: Tried["vocabulary"]) => {
  const about = kindOfField((signals[from] ?? old?.signals[from])?.fields[field]?.attribute ?? field);
  return about === "account" ? "account" : about === "person" ? "user" : field;
};
/** "/v1/orders", or "parcelo, FR" when it is cut by two things. Someone who may not be named leaves it empty. */
const nameOf = (by: Labels) => (Object.values(by).includes(SOMEONE) ? "" : Object.values(by).map((label) => label ?? "none").join(", "));

/** The same value at each past step, for the chart of an alert and for what is usual. */
const PART = 900;
/** Groups read for it at once, the furthest first. */
const LINES = 50;
type Ask = Question["ask"];
export const valuesOver = async (...asked: Parameters<typeof measuredOver>) => (await measuredOver(...asked)).points;
/** With the most events that were measured in one step, for one that waits for `atLeast`. */
export async function measuredOver(when: Watched, { from, to, step }: { from: number; to: number; step: number }, env: string, tried: Tried = inUse()): Promise<{ points: Point[]; most: number }> {
  if (when.source !== "question") return { points: [], most: 0 };
  // Where each order stood last week is not known: only where it stands now. How far a visit went is.
  if (halvesOf(when.ask).some(({ from }) => from.startsWith("flow:") && typeof tried.vocabulary.journeys?.[from]?.follow !== "string")) return { points: [], most: 0 };
  // One question holds a thousand points at most: a month by five minutes is asked in parts, each one a whole number of steps.
  const parts: { from: number; to: number }[] = [];
  for (let start = from; start < to; ) {
    const end = Math.min(to, (Math.floor(start / step) + PART) * step);
    parts.push({ from: start, to: end });
    start = end;
  }
  const { ask, atLeast = 0, than } = when;
  // Three failures of two hundred requests: what must be many enough is the requests.
  const { from: counted, where, by } = ask.dividedBy ? { by: ask.by, ...ask.dividedBy } : ask;
  // Which release was the last one is not the same all along.
  if (than === "last release") return { points: [], most: 0 };
  const wholeOf = async (asked: Ask, part: { from: number; to: number }) => {
    const answered = await answer({ ...asked, ...(asked.by?.length && { top: asked.top ?? LINES }), over: `${Math.round(step / 1000)}s` }, boundsFor({ ...tried, env, ...part }, asked));
    if (answered.state === "failed") throw new Error(answered.problem.says);
    return answered.state === "measured" && answered.data.shape === "time" ? answered.data.series : [];
  };
  /** The same, held against what it is compared with, moment by moment. */
  const seriesOf = async (asked: Ask, part: { from: number; to: number }) => {
    if (!than) return wholeOf(asked, part);
    const back = typeof than === "object" ? 0 : BACK[than];
    const before = await comparedAt(asked, than, env, part.to);
    const [now, then] = await Promise.all([wholeOf(asked, part), wholeOf(before!.before.ask, { from: part.from - back, to: part.to - back })]);
    const was = new Map(then.flatMap(({ by, points }) => points.map(({ at, value }) => [`${JSON.stringify(Object.values(by))} ${at + back}`, value])));
    return now.map(({ by, points }) => ({ by, points: points.map((point) => ({ ...point, value: more(point.value, was.get(`${JSON.stringify(Object.values(by))} ${point.at}`) ?? null) })) }));
  };
  const answers = await Promise.all(parts.map(async (part) => {
    // A share of three events says nothing: how many there were is asked too, and those moments are left out as they are when it is checked.
    const [series, counts] = await Promise.all([seriesOf(ask, part), atLeast > 1 ? wholeOf({ from: counted, where, by, top: ask.top, measure: "count" }, part) : null]);
    const enough = counts && new Set(counts.flatMap(({ by, points }) => points.flatMap(({ at, value }) => ((value ?? 0) >= atLeast ? [`${JSON.stringify(by)} ${at}`] : []))));
    return { series, enough, most: (counts ?? []).reduce((most, { points }) => points.reduce((more, { value }) => Math.max(more, value ?? 0), most), 0) };
  }));
  const at = new Map<number, number>();
  for (const { series, enough } of answers) {
    for (const { by, points } of series) {
      for (const { at: t, value, open } of points) if (value !== null && !open && (!enough || enough.has(`${JSON.stringify(by)} ${t}`))) at.set(t, at.has(t) ? (when.below ? Math.min : Math.max)(at.get(t)!, value) : value);
    }
  }
  return { points: [...at].toSorted(([a], [b]) => a - b).map(([t, v]) => ({ t, v })), most: Math.max(0, ...answers.map(({ most }) => most)) };
}

// ── A share to keep ──────────────────────────────────────────────────────────────────────────────────────────────────

const HOUR = 3_600_000;
/** How much of what may go wrong has gone wrong, in percent. Over 100 too when the last hour alone spends it too fast. */
async function spentAt({ ask, keep }: Extract<Watched, { source: "budget" }>, windowMs: number, looking: Looking): Promise<{ value: number | null; seen?: Seen }> {
  const allowed = Math.max(100 - keep, 0.0001);
  const missed = async (from: number) => {
    const answered = await answer(ask, boundsFor({ ...looking, from }, ask));
    if (answered.state === "failed") throw new Error(answered.problem.says);
    const value = answered.state === "measured" ? worst(answered.data, { source: "question", ask, below: true }) : null;
    return value === null ? null : 100 - value;
  };
  const whole = await missed(looking.to - windowMs);
  if (whole === null) return { value: null };
  const speed = windowMs > 24 * HOUR ? ((await missed(looking.to - HOUR)) ?? 0) / allowed : 0;
  return { value: Math.max(whole / allowed, speed / TOO_FAST) * 100, seen: { kept: 100 - whole, speed } };
}

// ── Schedules ────────────────────────────────────────────────────────────────────────────────────────────────────────

const DAY = 24 * HOUR;
/** A clock may be a moment ahead of another. */
const EARLY = 60_000;
/** The longest one. */
const MONTH = 31 * DAY;
/** The days to look at until one is of this clock, whatever the first. */
const daysOf = ({ monthDay }: Extract<ClockJson, { at: string }>) => (monthDay ? 33 : 9);

/** When it last ran. Null when it never ran where Vigie could see it. */
const lastRunOf = ({ runs, clock }: { runs: SelectionJson; clock: ClockJson }, { to: now, ...looking }: Looking) =>
  lastRun(runs, { ...looking, from: now - Math.max(8 * DAY, "every" in clock ? 3 * milliseconds(clock.every) : clock.monthDay ? 2 * MONTH : 0), to: now });
/** How long ago a run should have started, in minutes. 0 when it did. */
export function minutesLate(clock: ClockJson, last: number, now: number): number {
  const expected = "every" in clock ? last + milliseconds(clock.every) : lastTimeAt(clock, now);
  return "every" in clock || last < expected - EARLY ? Math.max(0, now - expected) / 60_000 : 0;
}

async function lastRun(runs: SelectionJson, looking: Looking): Promise<number | null> {
  const answered = await answer({ ...runs, rows: [], limit: 1 }, boundsFor(looking, runs));
  if (answered.state === "failed") throw new Error(answered.problem.says);
  if (answered.state !== "measured" || answered.data.shape !== "rows") return null;
  const at = answered.data.rows[0]?.at;
  return at === undefined || at === null ? null : typeof at === "number" ? at : Date.parse(String(at));
}

/** The first time a clock strikes after a run. One that came a moment early is that run. */
export function nextAfter(clock: ClockJson, last: number): number {
  if ("every" in clock) return last + milliseconds(clock.every);
  for (let day = 0; day < daysOf(clock); day++) {
    const time = lastTimeAt(clock, last + EARLY + day * DAY);
    if (time > last + EARLY) return time;
  }
  return last + daysOf(clock) * DAY;
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
/** This day of the month, or the last one of a month that has no such day. */
const isMonthly = (day: Date, wanted: number) => day.getUTCDate() === wanted || (day.getUTCDate() < wanted && new Date(day.getTime() + DAY).getUTCDate() === 1);
/** The last time a clock struck, by its own timezone. */
export function lastTimeAt(clock: Extract<ClockJson, { at: string }>, now: number): number {
  const { at, timezone = "UTC", on, monthDay } = clock;
  const [hour = 0, minute = 0] = at.split(":").map(Number);
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" });
  /** What the clock on the wall says, read as if it were UTC. */
  const wall = (time: number) => {
    const part = Object.fromEntries(parts.formatToParts(time).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(part.year!, part.month! - 1, part.day, part.hour, part.minute, part.second);
  };
  for (let back = 0; back < daysOf(clock); back++) {
    const day = new Date(wall(now) - back * DAY);
    if (on && !on.includes(DAYS[day.getUTCDay()]!)) continue;
    if (monthDay && !isMonthly(day, monthDay)) continue;
    const wanted = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), hour, minute);
    // The offset is read near the time itself, which may be on the other side of a change of hour.
    const guess = wanted - (wall(now) - Math.floor(now / 1000) * 1000);
    const time = guess - (wall(guess) - wanted);
    if (time <= now) return time;
  }
  return now;
}
