import { eachWay } from "../../sdk/json/each-way.ts";
import { type EntityJson, type FlowJson, type KnownJson, type ManifestJson, type SelectionJson } from "../../sdk/json/index.ts";
import { type AlertRule } from "../../sdk/v1.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { can } from "../access/can.ts";
import { peopleNow } from "../access/personal.ts";
import { nowReading } from "../access/reading.ts";
import { sigmaLine } from "../alerts.ts";
import { wouldFire } from "../answers/would-fire.ts";
import { dt } from "../api/http.ts";
import { type LogRow, ROW } from "../api/logs.ts";
import { type Access } from "../access/types.ts";
import { closest } from "../contract/suggest.ts";
import { query } from "../lib/clickhouse.ts";
import { IS_LINE } from "../lib/counted.ts";
import { inUnit } from "../lib/in-unit.ts";
import { saysOf } from "../lib/line-says.ts";
import { type Bounds, answer } from "../query/index.ts";
import { milliseconds } from "../query/time.ts";
import { vocabularyOf } from "./flow-lines.ts";
import { beforeKey, jobIn } from "./followed.ts";
import { carries, Reader, wayOf } from "./looks.ts";
import { isColumn, seenLately } from "./one.ts";
import { namesIn } from "./shown.ts";
import { definitionsOf } from "./store.ts";
import { type Journey, placed, type Understood } from "./understood.ts";
import { alertsOf, isUnder, isWatched, measuredNow, measuredOver, waitsFor, type Watched } from "./watching.ts";
import { behind, type Right, rightsBehind } from "./written.ts";

/** What the telemetry of the last days says about one definition. Not good: it is probably a mistake, and never forbidden. */
export type Finding = { at: string; says: string; good: boolean };

const DAY = 86_400_000;
const DAYS = 7;
const AT_ONCE = 4;
const many = (count: number, one: string) => `${count.toLocaleString("en-GB")} ${one}${count === 1 ? "" : "s"}`;

/**
 * Tries definitions on what the app really sent, before they are in use: a signal that matches nothing, a field nobody
 * sends, a job that was renamed, an alert that would have woken someone up forty times. What it says is an answer like any
 * other: whoever tries them learns no more than they may ask.
 */
export async function against(tried: ManifestJson & Partial<Understood>, project: string, env: string, by: { access: Access }, now = Date.now()): Promise<Finding[]> {
  // Read as whoever looks today reads it, and no question more than the store can hold.
  const { journeys: kept } = vocabularyOf(project);
  const sized = <M extends Partial<Understood>>(its: M): M => ({ ...its, ...(its.journeys && { journeys: Object.fromEntries(Object.entries(its.journeys).map(([id, one]) => [id, { ...one, ...(kept[id]?.lines && { lines: kept[id].lines }) }])) }) });
  const manifest = sized(tried);
  const week = { env, from: now - DAYS * DAY, to: now };
  const sees = peopleNow(env);
  const bounds: Bounds = { vocabulary: manifest, environment: env, time: { ...week, now }, reads: nowReading(), sees };
  const { manifest: known_, vigie } = definitionsOf(project);
  const applied = sized(known_);
  const holds: Record<Right, boolean> = { "personal-data:read": sees.people === "shown", "sql:run": sees.sql && can(by.access, "sql:run", { project, environment: env }) };
  const inUse = (selection: SelectionJson) => {
    try {
      return Bun.deepEquals(behind(applied, selection), behind(manifest, selection));
    } catch {
      return false;
    }
  };
  /** Runs a check only if whoever tries it may ask that. What is applied already was allowed by whoever applied it. */
  const allowed = (at: string, selection: SelectionJson, run: () => Promise<Finding[]>, sameAlert = true) => async (): Promise<Finding[]> => {
    if (sameAlert && inUse(selection)) return run();
    const missing = [...rightsBehind(behind(manifest, selection))].filter((right) => !holds[right]);
    return missing.length ? [{ at, good: false, says: `Not tried. ${missing.map((right) => ASKS[right]).join(" ")}` }] : run();
  };
  const [heard] = await query<{ first: number }>("SELECT toUnixTimestamp64Milli(toDateTime64(min(Timestamp), 3)) AS first FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3)", { params: { env, from: dt(week.from) }, timeout: 15 });
  const first = heard?.first || now;
  const watched = alertsOf(DEFAULT_PROJECT, applied);
  const checks: (() => Promise<Finding[]>)[] = [
    ...Object.keys(manifest.signals).map((id) => allowed(placed(`signals/${id}`), { from: id }, () => signal(placed(`signals/${id}`), { from: id }, Object.keys(manifest.signals[id]!.fields), bounds))),
    ...Object.keys(manifest.journeys ?? {}).map((id) => allowed(placed(`flows/${id}`), { from: id }, () => signal(placed(`flows/${id}`), { from: id }, [], bounds))),
    ...Object.entries(manifest.journeys ?? {}).filter(([id]) => applied.journeys[id]).map(([id, now]) => allowed(placed(`flows/${id}`), { from: id }, () => elsewhere(id, { ...applied.journeys[id]!, ...(!vigie && { before: true }) }, now, applied, bounds))),
    ...Object.keys(manifest.flows).map((id) => allowed(`flows/${id}`, { from: id }, () => signal(`flows/${id}`, { from: id }, [], bounds))),
    ...Object.entries(manifest.flows).filter(([, { jobs }]) => jobs).map(([id, flow]) => () => steps(`flows/${id}`, flow, manifest, week)),
    ...Object.entries(manifest.entities).map(([id, one]) => () => entity(`entities/${id}`, one, week)),
    () => carried(manifest, week),
    () => known(manifest, week),
    ...alertsOf(DEFAULT_PROJECT, manifest).flatMap(({ id, rule }) => {
      if (!isWatched(rule.when)) return [];
      const { when } = rule;
      const at = /^(jobs|routes)\//.test(id) ? id : `${id in (manifest.alerts ?? {}) ? "alerts" : id in manifest.monitors ? "monitors" : "schedules"}/${id}`;
      const same = watched.some((one) => one.id === id && Bun.deepEquals(one.rule.when, when));
      const selection = when.source === "late" ? when.runs : when.ask;
      return [allowed(at, selection, () => alert(at, { ...rule, when }, { vocabulary: manifest, sees: same && inUse(selection) ? { people: "shown", sql: true } : sees }, env, now, first, sees.people === "shown"), same)];
    }),
  ];
  const found: Finding[][] = Array.from(checks, () => []);
  let next = 0;
  const work = async () => {
    for (let mine = next++; mine < checks.length; mine = next++) found[mine] = await checks[mine]!();
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return found.flat();
}

const ASKS: Record<Right, string> = {
  "sql:run": "It holds SQL that is not applied yet, and trying it takes the right to write SQL on telemetry.",
  "personal-data:read": "It asks about one person, and you see aliases here.",
};

async function signal(at: string, selection: SelectionJson, fields: readonly string[], bounds: Bounds): Promise<Finding[]> {
  const counted = await answer({ ...selection, measure: "count" }, bounds);
  if (counted.state === "failed") return [{ at, good: false, says: counted.problem.says }];
  const count = counted.state === "measured" && counted.data.shape === "one" ? (counted.data.value ?? 0) : 0;
  if (!count) return [{ at, good: false, says: counted.state === "no data" && counted.because === "silent" ? `Nothing at all was heard from where it looks in ${DAYS} days.` : `Matches nothing in the last ${DAYS} days.` }];
  const found: Finding[] = [{ at, good: true, says: `${many(count, "event")} in the last ${DAYS} days.` }];
  if (!fields.length) return found;
  const listed = await answer({ ...selection, rows: fields, limit: 50 }, bounds);
  if (listed.state !== "measured" || listed.data.shape !== "rows") return found;
  const { rows } = listed.data;
  const missing = fields.filter((name) => rows.every((row) => row[name] === null || row[name] === undefined || row[name] === ""));
  return [...found, ...missing.map((name) => ({ at: `${at}.fields.${name}`, good: false, says: `Not sent with any of the last ${rows.length}.` }))];
}

/** How many of the last days would stand somewhere else than they do for whoever looks today. Said before anything is applied. */
async function elsewhere(id: string, before: Journey, now: Journey, applied: Understood, bounds: Bounds): Promise<Finding[]> {
  const { before: ruled, ...was } = before;
  if (typeof now.follow !== typeof was.follow || (Bun.deepEquals(was, now) && !(ruled && now.steps.some((step) => eachWay(step).some(({ on: { key } }) => key.startsWith("job:")))))) return [];
  const many_ = typeof now.follow === "string";
  const standing = async (vocabulary: Understood) => {
    // A visit has no name to follow it by from one reading to the other: those that went as far are counted.
    const said = await answer(many_ ? { from: id, measure: "count", by: ["reached"] } : { from: id, rows: ["id", "state", "step"], limit: MOST_FOLLOWED }, { ...bounds, vocabulary });
    if (said.state === "failed") return undefined;
    if (said.state !== "measured") return new Map<string, string>();
    if (said.data.shape === "groups") return new Map(said.data.groups.map(({ by, value }) => [String(by.reached), String(value ?? 0)]));
    return said.data.shape === "rows" ? new Map(said.data.rows.map((row) => [String(row.id), row.state === "done" ? "done" : `${String(row.state)} after "${String(row.step)}"`])) : undefined;
  };
  const [then, next] = await Promise.all([standing({ ...applied, journeys: { ...applied.journeys, [id]: before } }), standing({ ...(bounds.vocabulary as Understood) })]);
  const at = placed(`flows/${id}`);
  if (!then || !next) return [];
  const all = [...then.keys(), ...next.keys().filter((key) => !then.has(key))];
  if (!all.length) return [];
  if (many_) {
    const [reached, total] = [all.reduce((sum, key) => sum + Math.abs(Number(next.get(key) ?? 0) - Number(then.get(key) ?? 0)), 0), Math.max(...[then, next].map((each) => each.values().reduce((sum, one) => sum + Number(one), 0)))];
    return [{ at, good: !reached, says: reached ? `At least ${Math.ceil(reached / 2).toLocaleString("en-GB")} of ${total.toLocaleString("en-GB")} ${now.follow === "user" ? "people" : "visits"} would reach another step than today.` : `Every ${now.follow === "user" ? "one of them" : "visit"} reaches the step it reaches today.` }];
  }
  const moved = all.filter((key) => then.get(key) !== next.get(key));
  const [first] = moved;
  const of = `${all.length === MOST_FOLLOWED ? "the last " : ""}${all.length.toLocaleString("en-GB")}`;
  return [{ at, good: !first, says: first === undefined ? `All ${of} stand where they do today.` : `${moved.length.toLocaleString("en-GB")} of ${of} would stand elsewhere than today: ${first} is ${then.get(first) ?? "not followed"}, and would be ${next.get(first) ?? "followed no more"}.` }];
}
const MOST_FOLLOWED = 10_000;

async function entity(at: string, one: EntityJson, week: { env: string; from: number; to: number }): Promise<Finding[]> {
  const seen = await seenLately(one, week, 1000);
  return [seen.length ? { at, good: true, says: `${seen.length === 1000 ? "1,000 or more" : seen.length.toLocaleString("en-GB")} seen in the last ${DAYS} days, such as ${seen[0]!.id}.` } : { at, good: false, says: `No event of the last ${DAYS} days carries its id. It is looked for in ${one.ids.map((id) => (typeof id === "string" ? id : id.in)).join(", ")}.` }];
}

/** A flow of jobs finds a thing by the key of each run. A step whose runs never say it stays empty, and nothing else tells why. */
async function steps(at: string, { start, steps: others, jobs }: FlowJson, manifest: ManifestJson, { env, from, to }: { env: string; from: number; to: number }): Promise<Finding[]> {
  const { entity, first } = jobs!;
  const all = [{ ...first, on: start, optional: false }, ...others].flatMap(({ name, on, optional }) => { const job = jobIn(on, manifest); return job ? [{ name, job, optional }] : []; });
  const rows = await query<{ kind: string; runs: number; said: number }>(
    "SELECT toString(TaskKind) AS kind, uniq(TaskId) AS runs, uniqIf(TaskId, LogAttributes['task.key'] != '' AND startsWith(LogAttributes['task.key'], {before:String})) AS said FROM logs WHERE Kind = 'task' AND TaskKind IN {jobs:Array(String)} AND Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) GROUP BY kind",
    { params: { jobs: all.map(({ job }) => job), before: beforeKey(manifest.entities[entity]), env, from: dt(from), to: dt(to) }, timeout: 15 },
  );
  const named = manifest.entities[entity]?.ids.find((id): id is string => typeof id === "string" && !id.includes("."));
  return all.flatMap(({ name, job, optional }): Finding[] => {
    const { runs = 0, said = 0 } = rows.find(({ kind }) => kind === job) ?? {};
    if (said || (optional && !runs)) return [];
    const says = runs ? `None of the ${many(runs, "run")} of ${job} says which ${entity} it is for.${named ? ` Give the job ${named},` : " Give it a key,"} or start your app again if this flow is new.` : `${job} did not run in the last ${DAYS} days.`;
    return [{ at: `${at}.steps.${name}`, good: false, says }];
  });
}

const LOGS = 1_000;
/** How many of the last logs carry a field, how one of them reads, and the first whose title falls away, with what it lacks. A field that is rare is looked for in the whole week. */
async function carried({ logs = {}, meant }: Partial<Understood>, { env, from, to }: { env: string; from: number; to: number }): Promise<Finding[]> {
  const all = Object.entries(logs);
  if (!all.length) return [];
  const read = (more: string, params: Record<string, unknown> = {}, most = LOGS) =>
    query<LogRow>(`SELECT ${ROW} FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND ${IS_LINE}${more} ORDER BY Timestamp DESC LIMIT ${most}`, { params: { env, from: dt(from), to: dt(to), ...params }, timeout: 15 });
  const last = await read("");
  const sent = [...new Set(last.flatMap(({ attrs }) => Object.keys(attrs)))];
  const found = await Promise.all(all.map(async ([field, one]): Promise<Finding[]> => {
    const at = `logs/${field}`;
    const among = last.filter(({ attrs }) => carries(attrs, field));
    const rows = among.length ? among : await read(" AND arrayExists(name -> name = {field:String} OR startsWith(name, concat({field:String}, '.')), mapKeys(LogAttributes))", { field }, 50);
    const of = `the last ${many(last.length, "log")}`;
    if (!rows.length) { const near = closest(field, [...new Set(sent.map((name) => name.split(".", 1)[0]!))]); return [{ at, good: false, says: `No log of the last ${DAYS} days carries it.${near ? ` "${near}" is carried.` : ""}` }]; }
    const reader = new Reader({ logs: { [field]: one }, meant }, env);
    const drawn = rows.map((row) => { const own = saysOf(row); const its = reader.of(row.attrs, { ...row, message: own }); return { own, its, ...its.drawn() }; });
    const example = drawn.find(({ title }) => title !== null) ?? drawn[0]!;
    const count = among.length ? `${among.length.toLocaleString("en-GB")} of ${of}` : `None of ${of}, and some before them`;
    const findings: Finding[] = [{ at, good: true, says: `${count}; for example: ${cut([example.title ?? example.own, ...(example.title === null ? example.columns.slice(0, 2).map(({ label, says }) => `${label} ${says}`) : [])].join(", "))}` }];
    const holes = one.says ? drawn.filter(({ title }) => title === null) : [];
    if (holes.length) {
      const [first] = holes;
      const lacks = first!.its.lacks(one.says!);
      const near = lacks.flatMap((name) => (sent.includes(name) ? [] : (closest(name, sent.filter((other) => other === field || other.startsWith(`${field}.`))) ?? [])))[0];
      findings.push({ at: `${at}.title`, good: false, says: `Not on ${holes.length === drawn.length ? "any" : holes.length.toLocaleString("en-GB")} of them, which keep their own words. The newest is "${cut(first!.own)}": it has no ${lacks.join(" and no ") || "words"}.${near ? ` It is sent as ${near}.` : ""}` });
    }
    for (const [label, fact] of Object.entries(one.columns ?? {})) {
      const lacks = drawn.map(({ its }) => its.lacks(wayOf(fact)));
      if (!lacks.every(({ length }) => length)) continue;
      const near = closest(lacks[0]![0]!, sent.filter((other) => other.startsWith(`${field}.`)));
      findings.push({ at: `${at}.columns.${label}`, good: false, says: `On none of them: ${lacks[0]!.join(", ")} is not sent.${near ? ` ${near} is.` : ""}` });
    }
    return findings;
  }));
  return found.flat();
}
const cut = (text: string) => { const one = text.replace(/\s+/g, " ").trim(); return one.length > 120 ? `${one.slice(0, 119)}…` : one; };

/** Jobs and routes are pointed at by name. One that nobody met lately was renamed, or is not there yet. */
async function known({ jobs, routes }: ManifestJson, { env, from, to }: { env: string; from: number; to: number }): Promise<Finding[]> {
  if (![jobs, routes].some((kind) => Object.keys(kind).length)) return [];
  const [row] = await query<{ jobs: string[]; routes: string[] }>(
    "SELECT groupUniqArrayIf(2000)(TaskKind, TaskKind != '') AS jobs, arrayConcat(groupUniqArrayIf(2000)(LogAttributes['route.name'], LogAttributes['route.name'] != ''), groupUniqArrayIf(2000)(concat(Method, ' ', Route), Route != ''), groupUniqArrayIf(2000)(toString(Route), Route != '')) AS routes FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3)",
    { params: { env, from: dt(from), to: dt(to) }, timeout: 15 },
  );
  const look = (kind: "jobs" | "routes", names: string[], what: string) =>
    names.filter((name) => !row?.[kind].includes(name)).map((name): Finding => {
      const near = closest(name, row?.[kind] ?? []);
      return { at: `${kind}/${name}`, good: false, says: `${what} in the last ${DAYS} days.${near ? ` "${near}" was.` : ""}` };
    });
  const met = [...look("jobs", Object.keys(jobs), "This job was not seen"), ...look("routes", Object.keys(routes), "This route was not called")];
  const unsent = (kind: "jobs" | "routes", all: ManifestJson["jobs"]) => Object.entries(all).filter(([name]) => !met.some(({ at }) => at === `${kind}/${name}`)).map(([name, one]) => unsaid(kind, name, one, { env, from, to }));
  return [...met, ...(await Promise.all([...unsent("jobs", jobs), ...unsent("routes", routes)])).flat()];
}

const LAST = 200;
/** What its line and its columns speak of, when none of the last ones carried it. */
async function unsaid(kind: "jobs" | "routes", name: string, { says, columns }: KnownJson, { env, from, to }: { env: string; from: number; to: number }): Promise<Finding[]> {
  const asked = [...new Set([...namesIn(says), ...namesIn(columns)])].filter((attribute) => !isColumn(attribute));
  if (!asked.length) return [];
  const which = kind === "jobs" ? "Kind = 'task' AND TaskKind = {name:String}" : "Kind = 'request' AND (LogAttributes['route.name'] = {name:String} OR Route = {name:String} OR concat(Method, ' ', Route) = {name:String})";
  const [row] = await query<{ sent: string[] }>(
    `SELECT groupUniqArrayArray(names) AS sent FROM (SELECT mapKeys(LogAttributes) AS names FROM logs WHERE ${which} AND Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) ORDER BY Timestamp DESC LIMIT ${LAST})`,
    { params: { name, env, from: dt(from), to: dt(to) }, timeout: 15 },
  );
  const missing = asked.filter((attribute) => !row?.sent.includes(attribute));
  return missing.map((attribute) => ({ at: `${kind}/${name}`, good: false, says: `None of the last ${LAST} ${kind === "jobs" ? "runs" : "calls"} carries ${attribute}, so its line would be empty there.` }));
}

const MOST_WINDOWS = 900;
async function alert(at: string, rule: AlertRule & { when: Watched }, tried: Pick<Bounds, "vocabulary" | "sees">, env: string, now: number, /** Vigie has known this app since then, or for longer. */ first: number, tellsWhy: boolean): Promise<Finding[]> {
  const window = Number.parseInt(rule.window) * 1000;
  try {
    const { value, most } = await measuredNow(rule.when, window, env, now, tried);
    // Some came, and fewer than it asks for: it waits, as it was told to.
    const waits = waitsFor(rule.when);
    const written = value === null ? (waits && most ? `Not enough yet: ${most.toLocaleString("en-GB")} of the ${waits.toLocaleString("en-GB")} it waits for` : "Nothing measured now") : `Now ${inUnit(Math.round(value * 100) / 100, rule.unit)}`;
    if (rule.when.source === "late") return [{ at, good: value !== null && value <= rule.above!, says: value === null ? "It has not run where Vigie can see it, so nobody would be told." : value > rule.above! ? `Late now, by ${Math.round(value)} min.` : "On time." }];
    if (rule.when.source === "budget") return [{ at, good: value !== null && value <= 100, says: value === null ? `${written}.` : `Now ${Math.round(value).toLocaleString("en")}% of its budget is used.` }];
    const from = Math.ceil((now - Math.min(DAYS * DAY, MOST_WINDOWS * window)) / window) * window;
    const { points: past, most: ever } = await measuredOver(rule.when, { from, to: now, step: window }, env, tried);
    const line = rule.sigma ? sigmaLine(past.map(({ v }) => v), rule.sigma)?.line : (rule.below ?? rule.above);
    if (line === undefined) return [{ at, good: false, says: `${written}. It needs 24 windows of history to know what is usual, and has ${past.length}.` }];
    // Usual is an average and how far it goes from it. Of what is rare or goes up and down a lot, that is under zero.
    if (rule.sigma && isUnder(rule) && line <= 0 && rule.when.source === "question" && !rule.when.than && !rule.when.ask.from.startsWith("metric:"))
      return [{ at, good: false, says: `${written}. It varies too much to be under usual: the limit would be ${line === 0 ? "zero" : "under zero"}, so it can never fire. Write a number, or a longer \`over\`.` }];
    const values = Array<number | null>(Math.ceil((now - from) / window)).fill(null);
    for (const { t, v } of past) values[Math.floor((t - from) / window)] = v;
    const fired = wouldFire({ start: from, step: window, values }, { at: line, under: isUnder(rule), hold: rule.for ? milliseconds(rule.for as "1s") : 0 }).length;
    const crossed = value !== null && (isUnder(rule) ? value < line : value > line);
    const today = `${written}${crossed ? ", past its limit" : ""}.`;
    if (!past.length && value === null && waits && Math.max(most, ever)) return [{ at, good: false, says: `Not enough yet: never more than ${Math.max(most, ever).toLocaleString("en-GB")} of the ${waits.toLocaleString("en-GB")} it waits for in one window, and it stays quiet until then.` }];
    if (!past.length && value === null) return [{ at, good: false, says: "Nothing measured, now or lately." }];
    if (!past.length) return [{ at, good: value !== null && !crossed, says: `${today} Vigie knows this app for too short a time to say how often it would have fired.` }];
    const hours = Math.max(1, Math.round((now - Math.max(from, first)) / 3_600_000));
    const days = Math.max(1, Math.round(hours / 24));
    const asked = hours < 36 ? (hours === 1 ? "hour" : `${hours} hours`) : `${days} days`;
    return [{ at, good: (value !== null || (waits !== null && most > 0)) && !crossed && fired <= days * 3, says: `${today} In the last ${asked} it would ${fired ? `have fired ${many(fired, "time")}` : "never have fired"}.` }];
  } catch (error) {
    // What the store says can quote what was recorded.
    return [{ at, good: false, says: tried.sees.people === "shown" && !tellsWhy ? "It could not be measured." : String(error instanceof Error ? error.message : error).slice(0, 300) }];
  }
}
