import { TOOK } from "../lib/took.ts";
import { heldBy } from "../answers/blocked.ts";
import { blamed, gapOf, missedOf, periodOf, plannedOf, type Plan } from "../answers/on-time.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { config } from "../config.ts";
import { readBy } from "../definitions/known.ts";
import { definitionsOf } from "../definitions/store.ts";
import { registry } from "../extensions/index.ts";
import { query } from "../lib/clickhouse.ts";
import { milliseconds } from "../query/time.ts";
import { type ClockJson, type ManifestJson } from "../../sdk/json/index.ts";
import { DAY, MINUTE } from "./clock.ts";
import { drawnRun, heartbeats } from "./heartbeats.ts";
import { fileOf, readsFolder } from "../lib/source.ts";
import { HttpError, dt, scopeOf, scopeParams } from "./http.ts";
import { workerLife } from "./open-runs.ts";
import { projectHere } from "./place.ts";
import { releaseNow } from "./process-board.ts";
import { BEGINS, GAVE_UP, OF_ID, SETTLES } from "./queues.ts";
import { switchesAt, switchedOf } from "./switches.ts";
import { standsIn } from "../state/stands.ts";

const DAYS = 14;
/** More marks than this are one band. */
const MARKS = 1440;
/** `day` is midnight for the reader. */
export type SchedulesInput = { env: string; to: number; day: number };
/** One day of the last fourteen: the runs that are over against those there should have been, however often each was tried. */
export type DayRuns = { ran: number; planned: number; bad: number } | null;
export type Schedule = {
  id: string; name: string;
  /** It runs elsewhere, and only says that it ran. */
  heartbeat: boolean;
  every: string; at: string; words: string;
  ran: number[]; ahead: number[]; missed: number[];
  next: number | null; last: number;
  /** late: it should have run and did not. failed: it ran, and did not end well. off: someone turned it off. */
  state: "late" | "failed" | "off" | "";
  days: DayRuns[];
  /** How far apart its runs are, in ms: the shortest of its next gaps, as a job of the weekdays runs once a day. 0 when nothing says it. */
  pace: number;
};

export type Planned = { kind: string; plan: Plan; every: string; at: string; words: string; switch: string; grace: number; /** When the app itself plans its next run. */ next?: number };

const monthly = (day: number, at: string) => `Day ${day}, ${at.padStart(5, "0")}`;
const CRON_DAYS = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const clocked = (clock: ClockJson): Pick<Planned, "plan" | "every" | "at" | "words"> => {
  if ("every" in clock) return { plan: { every: milliseconds(clock.every), at: "", timezone: "UTC" }, every: clock.every, at: "", words: "" };
  const { at, timezone = "UTC", on, monthDay: day } = clock;
  if (day) return { plan: { every: 0, at, timezone, day }, every: "", at: "", words: monthly(day, at) };
  const days = on?.length ? on.map((day) => CRON_DAYS[day]).toSorted((a, b) => a - b).join(",") : undefined;
  return { plan: { every: 0, at, timezone, ...(days && { on: days }) }, every: "", at: "", words: cronWords(`${Number(at.split(":")[1])} ${Number(at.split(":")[0])} * * ${days ?? "*"}`) };
};
/** The jobs that applied definitions give a clock: with `about(job, …)`, or with `schedule(…)` on the runs of one job. */
export const appliedPlans = (manifest: Pick<ManifestJson, "schedules" | "signals">): Omit<Planned, "switch">[] =>
  Object.values(manifest.schedules).flatMap(({ runs, clock, late }) => {
    const { job } = readBy(manifest, runs);
    return job ? [{ kind: job, grace: milliseconds(late), ...clocked(clock) }] : [];
  });

function spokenPeriod(ms: number) {
  const [unit, name] = ([[60 * MINUTE, "h"], [MINUTE, "m"]] as const).find(([length]) => ms % length === 0) ?? [1000, "s"];
  return `${Math.max(1, Math.round(ms / unit))}${name}`;
}
/** The clocks that an app says itself: those of its outbox, and of the schedulers its framework has. */
const clocksOf = (env: string, grace: number): Planned[] =>
  standsIn(env).clocks.flatMap(({ kind, every = 0, at = "", cron, timezone = "UTC", monthDay: day, next, switch: flag = "" }): Planned[] => {
    if (!every && !at && !cron) return [];
    const words = cron ? cronWords(cron) : day ? monthly(day, at) : "";
    return [{ kind, plan: { every, at, timezone, ...(day && { day }), ...(cron && { cron }) }, every: every ? spokenPeriod(every) : "", at: words ? "" : at, words, switch: flag, grace, ...(next && { next: Date.parse(next) }) }];
  });
/** The next times, from the one the app has planned: a clock that ticks can start from any second. */
function timesAhead({ plan, next }: Planned, from: number, to: number, most: number) {
  if (!next || !plan.every) return plannedOf(plan, from, to, most);
  const first = next + Math.max(0, Math.floor((from - next) / plan.every) + 1) * plan.every;
  return Array.from({ length: Math.min(most, Math.max(0, Math.ceil((to - first) / plan.every))) }, (_, i) => first + i * plan.every);
}

/** When it runs next. Some run once a year. */
export const nextOf = (planned: Planned, from: number) => timesAhead(planned, from, from + 366 * DAY, 1)[0] ?? null;

/** What the app says of itself comes after what a file says of it, and what is applied says it last. */
export function plans(env: string): Planned[] {
  const grace = (registry.catalog.lateAfterSeconds ?? 300) * 1000;
  const shipped = Object.entries(registry.catalog.tasks).flatMap(([kind, { every = "", at = "", timezone = config.timezone, switch: flag = "" }]): Planned[] =>
    every || at ? [{ kind, plan: { every: periodOf(every), at, timezone }, every, at, words: "", switch: flag, grace }] : [],
  );
  const outbox = clocksOf(env, grace);
  const applied = appliedPlans(definitionsOf(projectHere() ?? DEFAULT_PROJECT).manifest).map((one): Planned => ({ ...one, switch: outbox.find(({ kind }) => kind === one.kind)?.switch ?? registry.catalog.tasks[one.kind]?.switch ?? "" }));
  return [...new Map([...shipped, ...outbox, ...applied].map((one) => [one.kind, one])).values()];
}

/** The tries, each with the run it is of: a schedule may be one row of the app, with one id for years. */
const tries = (these: string) => `SELECT *, sum(begins) OVER (PARTITION BY kind, id ORDER BY ended ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW) AS round FROM (SELECT TaskKind AS kind, TaskId AS id, Timestamp AS ended, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) - toInt64(DurationMs) AS began, ${TOOK} AS took, Outcome AS how, ${SETTLES} AS settled, ${GAVE_UP} AS failed, LogAttributes['workerId'] AS worker, ${BEGINS} AS begins
  FROM logs WHERE Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Environment = {env:String} AND Kind = 'task' AND ${these} ${OF_ID})`;

/** What starts on a clock: when it ran today, when it should have and did not, and when it runs next. */
export async function scheduleBoard({ env, to, day }: SchedulesInput): Promise<{ now: number; day: number; schedules: Schedule[] }> {
  const all = plans(env);
  const scope = scopeOf({ env, from: day - (DAYS - 1) * DAY, to });
  const params = { ...scopeParams(scope), day: dt(Math.min(day, to - 2 * 60 * MINUTE)), start: Math.floor(scope.from / 1000), kinds: all.map(({ kind }) => kind) };
  const [today, counts, switches] = await Promise.all([
    query<{ kind: string; runs: [number, string][] }>(`SELECT kind, arraySort(groupArray(tuple(at, outcome))) AS runs FROM (SELECT kind, min(began) AS at, argMax(how, ended) AS outcome FROM (${tries("TaskKind IN {kinds:Array(String)}")}) GROUP BY kind, id, round ORDER BY at DESC LIMIT ${MARKS * 2} BY kind) GROUP BY kind`, { params: { ...params, from: params.day } }),
    query<{ kind: string; slot: number; ran: number; bad: number; last: number }>(`SELECT kind, intDiv(toUnixTimestamp(at) - {start:Int64}, 86400) AS slot, countIf(over) AS ran, countIf(bad) AS bad, toUnixTimestamp(max(at)) * 1000 AS last FROM (SELECT kind, max(ended) AS at, max(settled) AS over, argMax(failed, ended) AS bad FROM (${tries("TaskKind IN {kinds:Array(String)}")}) GROUP BY kind, id, round) GROUP BY kind, slot ORDER BY slot`, { params }),
    switchesAt(env, to),
  ]);
  const isOff = (flag: string) => switches.some(({ key, on, unavailable }) => key === flag && (!on || unavailable));
  const own = all.map((planned): Schedule => {
    const { kind, plan, every, at, words, switch: flag, grace } = planned;
    const runs = today.find((row) => row.kind === kind)?.runs.map(([at, outcome]) => ({ at: Number(at), outcome })) ?? [];
    const past = counts.filter((row) => row.kind === kind);
    const last = runs.at(-1)?.at ?? past.at(-1)?.last ?? 0;
    const off = isOff(flag);
    // Nothing is missed before the first run anyone saw.
    const missed = off || !last ? [] : missedOf({ plan, runs: runs.map(({ at }) => at), last, from: day, now: to, grace });
    const late = missed.length > 0 && missed.at(-1)! > last;
    const next = off ? null : nextOf(planned, to);
    const first = Number(past[0]?.slot ?? DAYS);
    return {
      id: kind, name: kind, heartbeat: false, every, at, words,
      ran: runs.map(({ at }) => at).filter((at) => at >= day), missed, next, last,
      ahead: off ? [] : timesAhead(planned, to, day + DAY, MARKS),
      pace: gapOf(plan, to),
      state: off ? "off" : late ? "late" : runs.at(-1)?.outcome === "failed" ? "failed" : "",
      days: Array.from({ length: DAYS }, (_, slot) => {
        if (slot < first) return null;
        const row = past.find((one) => Number(one.slot) === slot);
        const ran = Number(row?.ran ?? 0);
        const whole = plan.every ? Math.round(DAY / plan.every) : plannedOf(plan, scope.from + slot * DAY - 1, scope.from + (slot + 1) * DAY, MARKS).length;
        // Half a day is known of the first one, and of today.
        const planned = slot === first ? ran : slot < DAYS - 1 ? whole : ran + missed.length;
        return { ran, planned: Math.max(ran, planned), bad: Number(row?.bad ?? 0) };
      }),
    };
  });
  const elsewhere = heartbeats({ env }).map(({ id, name, state, next, plan, clock, last, runs }): Schedule => {
    const inDay = runs.filter(({ at }) => at >= day);
    return {
      id: `beat:${id}`, name, heartbeat: true, every: plan && "every" in plan ? clock.replace("every ", "") : "", at: "", words: plan && "cron" in plan ? cronWords(plan.cron) : "",
      ran: inDay.filter(({ outcome }) => outcome !== "missed").map(({ at }) => at), missed: inDay.filter(({ outcome }) => outcome === "missed").map(({ at }) => at), ahead: next && next > to && next < day + DAY ? [next] : [],
      pace: plan ? gapOf("every" in plan ? { every: plan.every * 1000, at: "", timezone: "" } : { every: 0, at: "", ...plan }, to) : 0,
      next, last: last ?? 0, state: state === "paused" ? "off" : state === "late" ? "late" : state === "failed" ? "failed" : "",
      days: Array.from({ length: DAYS }, (_, slot) => {
        const begins = scope.from + slot * DAY;
        const here = runs.filter(({ at }) => at >= begins && at < begins + DAY);
        return here.length ? { ran: here.filter(({ outcome }) => outcome !== "missed").length, planned: here.length, bad: here.filter(({ outcome }) => outcome === "failed" || outcome === "stuck").length } : null;
      }),
    };
  });
  const rank = ({ state }: Schedule) => ({ late: 0, failed: 1, "": 2, off: 3 })[state];
  return { now: to, day, schedules: [...own, ...elsewhere].toSorted((a, b) => rank(a) - rank(b) || (a.next ?? Infinity) - (b.next ?? Infinity) || a.name.localeCompare(b.name)) };
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
/** "30 2 * * *" is 02:30. What has no short name stays as it was written. */
export function cronWords(cron: string) {
  const [minute, hour, date, month, week] = cron.split(/\s+/);
  if (!/^\d+$/.test(minute ?? "") || !/^\d+$/.test(hour ?? "") || date !== "*" || month !== "*") return cron;
  const at = `${hour!.padStart(2, "0")}:${minute!.padStart(2, "0")}`;
  if (week === "*") return at;
  if (week === "1-5" || week === "1,2,3,4,5") return `Weekdays ${at}`;
  if (/^[0-6]$/.test(week!)) return `${WEEKDAYS[Number(week)]} ${at}`;
  return /^[0-6](,[0-6])+$/.test(week!) ? `${week!.split(",").map((day) => WEEKDAYS[Number(day)]!.slice(0, 3)).join(", ")} ${at}` : cron;
}

/** As the app wrote it down: one line for each thing it says. */
const declaredAs = (id: string, info: object) => [`"${id}": {`, ...Object.entries(info).filter(([, value]) => value !== undefined && value !== "").map(([key, value]) => `  ${key}: ${JSON.stringify(value)},`), "}"].join("\n");
/** The code is not worth a longer wait: without it only its button is missing. */
const PATIENT = 800;
const handlerAt = async (path: string, env: string) => fileOf(path, readsFolder() ? null : await releaseNow(env));

const RUNS = 14;
/** One schedule: its last runs, and who should have started the one that did not come. */
export async function scheduleFile({ env, to, id }: { env: string; to: number; id: string }) {
  if (id.startsWith("beat:")) {
    const beat = heartbeats({ env }).find((one) => `beat:${one.id}` === id);
    if (!beat) throw new HttpError(404, "This schedule is gone.");
    const runs = beat.runs.slice(-RUNS).map(drawnRun);
    return { runs, usual: middle(runs.flatMap(({ took }) => (took ? [took] : []))), alert: beat.alert, declared: "", file: null, switched: [], worker: null, beat: { id: beat.id, paused: beat.state === "paused", fromSdk: beat.fromSdk } };
  }
  const info = registry.catalog.tasks[id];
  const planned = plans(env).find(({ kind }) => kind === id);
  if (!planned) throw new HttpError(404, "This schedule is gone.");
  const scope = scopeOf({ env, from: to - 30 * DAY, to });
  const [rows, life, switched, file] = await Promise.all([
    query<{ id: string; at: number; took: number | null; outcome: string; worker: string }>(`SELECT id, min(began) AS at, argMax(tuple(took), ended).1 AS took, argMax(how, ended) AS outcome, argMax(worker, ended) AS worker FROM (${tries("TaskKind = {kind:String}")}) GROUP BY id, round ORDER BY at DESC LIMIT ${RUNS}`, { params: { ...scopeParams(scope), kind: id } }),
    workerLife(scope),
    planned.switch ? switchedOf({ key: planned.switch, env }) : [],
    info?.handler ? Promise.race([handlerAt(info.handler, env), Bun.sleep(PATIENT)]).catch(() => null) : null,
  ]);
  const runs = rows.toReversed();
  const name = blamed(rows.map(({ worker }) => worker));
  const last = name ? life.get(name) : undefined;
  return {
    runs: runs.map(({ id: run, at, took, outcome }) => ({ id: run, at: Number(at), took: took ?? undefined, bad: outcome === "failed", missed: false })),
    usual: middle(runs.flatMap(({ took }) => (took === null ? [] : [took]))), alert: null, declared: declaredAs(id, { every: planned.every, at: planned.at, ...(planned.at && { timezone: planned.plan.timezone }), switch: planned.switch, ...info, clock: planned.every || planned.at ? "" : planned.words }), /** What it runs. The address is there when Vigie can read the code. */ file: info?.handler ? { path: info.handler, url: file?.url ?? "" } : null,
    switched,
    worker: name && heldBy(last, to) ? { name, since: last!.last } : null, beat: null,
  };
}
export type ScheduleFile = Awaited<ReturnType<typeof scheduleFile>>;
const middle = (values: readonly number[]) => values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
