import { LAST_TOOK } from "../lib/took.ts";
import type { Process, Step } from "../../sdk/v1.ts";
import type { DeadlineJson } from "../../sdk/json/index.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import type { Blocker } from "../answers/blocked.ts";
import { Counted, Levels, limitOf, stagesOf, type Road, type Slots } from "../answers/road.ts";
import { config } from "../config.ts";
import { flowNow, type FlowNow, flowsIn, flowsNow, waitsFor } from "../definitions/flows.ts";
import { idIn, placesOf } from "../definitions/one.ts";
import { boundsOf } from "../definitions/show.ts";
import { definitionsOf } from "../definitions/store.ts";
import { followed } from "../definitions/followed.ts";
import { accountName, loadPeople } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { fileOf, localFile, readsFolder } from "../lib/source.ts";
import { asked } from "../definitions/asked.ts";
import { clockOf, DAY, type Clock } from "./clock.ts";
import { type Actor, dt, HttpError, type ScopeInput } from "./http.ts";
import { LOOK_BACK, type OpenRun } from "./open-runs.ts";
import { projectHere } from "./place.ts";
import { FOLLOWED, readQueues, type Queue } from "./queues.ts";
import { slotsOf, type Straight, type Thing, thingsOf } from "./things.ts";

const POINTS = 60;
export type StepNow = {
  kind: string; label: string; stage: number; provider: boolean; limit: number;
  /** In hand at this step, and how long the first of them has been. */
  waiting: number; oldest: number; late: number; failed: number;
  blocker: Blocker | null;
  /** What came through it, moment by moment, from `clock`. */
  passed: number[] | null;
  /** How many of those of the period are through it. */
  through: number;
  /** Half of its runs took less, in ms, and when the last of those that gave up did. 0: not known. */
  usual: number; failedAt: number;
  /** What it is on, for one that is no job: "route:orders.pay". */
  on?: string;
};
export type ProcessNow = {
  id: string; title: string; /** What many of them are called, "orders", and one. */ noun: string; one: string;
  /** All those of the period, whatever became of them. */
  began: number;
  underWay: number; /** At a step that is blocked, or given up. */ stuck: number; late: number; failed: number; finished: number;
  /** Those that something ended before the last step, by its word: "Cancelled". Left out when nothing ends this flow. */
  ended?: { as: string; count: number }[];
  /** So many that nobody looked for those that began again after something ended them: they still count as ended. */
  tooMany?: true;
  /** Half of those that finished took less, in ms. */
  usual: number;
  /** Since when a step is blocked. 0 when none is. */
  since: number;
  /** Null for a flow: its answers count what is so now, not what was. */
  trend: { underWay: number[]; stuck: number[]; late: number[]; finished: number[] } | null;
  /** The first moment of `passed`, and how long each one is. */
  clock: Pick<Clock, "start" | "step">;
  steps: StepNow[];
};

const plural = (noun: string) => (noun.endsWith("y") ? `${noun.slice(0, -1)}ies` : noun.endsWith("s") ? noun : `${noun}s`);
const count = <T>(all: readonly T[], test: (one: T) => boolean) => all.reduce((sum, one) => sum + (test(one) ? 1 : 0), 0);

/** What a page says of a process, out of its things as they come. Those that are over are counted and let go of. */
class Summary {
  readonly open: Thing[] = [];
  #slots: Slots;
  #stages: Step[][];
  #limits: Map<string, number>;
  #passed: Map<string, Counted>;
  #began = 0;
  #took: number[] = [];
  #finished: Counted;
  #underWay: Levels;
  #late: Levels;
  constructor(private process: Process, private queues: ReadonlyMap<string, Pick<Queue, "blocker" | "usual">>, private clock: Clock) {
    this.#slots = { start: clock.start, step: clock.step, count: clock.count };
    this.#stages = stagesOf(process);
    const steps = this.#stages.flat();
    this.#limits = new Map(steps.map((step) => [step.kind, limitOf(step)]));
    this.#passed = new Map(steps.map(({ kind }) => [kind, new Counted(this.#slots)]));
    [this.#finished, this.#underWay, this.#late] = [new Counted(this.#slots), new Levels(this.#slots), new Levels(this.#slots)];
  }
  #limit = (kind: string) => this.#limits.get(kind)!;
  #blocked = (kind: string) => this.queues.get(kind)?.blocker ?? null;

  /** Those the store counted by itself. */
  addStraight({ count: many, took, finished, underWay, late, through, passed }: Straight) {
    this.#began += many;
    for (const one of took) this.#took.push(one);
    const all = (counted: Counted, sum: number, [slots, counts]: Straight["finished"]) => { counted.all += sum; slots.forEach((slot, i) => { if (slot in counted.values) counted.values[slot]! += counts[i]!; }); };
    all(this.#finished, many, finished);
    this.#stages.flat().forEach(({ kind }, i) => all(this.#passed.get(kind)!, through[i] ?? 0, slotsOf(passed, i)));
    for (const [levels, [slots, by]] of [[this.#underWay, underWay], [this.#late, late]] as const) slots.forEach((slot, i) => levels.change(slot, by[i]!));
  }
  add(things: readonly Thing[]) {
    const { from } = this.clock.scope;
    for (const one of things) {
      const { road } = one;
      // One that gave up before the period is history. One that waits is not, however long ago it came.
      if (road.ended ? road.ended < from : !road.at.some(({ failed, since }) => !failed || since >= from)) continue;
      this.#began++;
      this.#underWay.add({ from: road.began, to: road.ended || Infinity });
      for (const { kind, from: came, to } of road.passed) {
        this.#passed.get(kind)!.add(to);
        const limit = this.#limit(kind);
        if (limit && to - came > limit) this.#late.add({ from: came + limit, to });
      }
      const [late] = road.at.filter((place) => place.late);
      if (late) this.#late.add({ from: late.since + this.#limit(late.kind), to: Infinity });
      if (!road.ended) this.open.push(one);
      else { if (road.ended > road.began) this.#took.push(road.ended - road.began); this.#finished.add(road.ended); }
    }
  }

  get now(): ProcessNow {
    const { process, open } = this;
    const stuck = open.filter(({ road }) => road.at.some(({ kind, failed, state }) => failed || (state !== "scheduled" && this.#blocked(kind))));
    const stopped = new Levels(this.#slots);
    for (const { road } of stuck) stopped.add({ from: Math.min(...road.at.filter(({ kind, failed }) => failed || this.#blocked(kind)).map(({ kind, since, failed }) => (failed ? since : Math.max(since, this.#blocked(kind)!.since)))), to: Infinity });
    const steps = this.#stages.flatMap((stage, i) => stage.map((step) => this.#step(step, i)));
    return {
      id: process.id, title: process.title, noun: plural(process.subject), one: process.subject, began: this.#began,
      underWay: open.length, stuck: stuck.length, late: count(open, ({ road }) => road.at.some(({ late }) => late)), failed: count(open, ({ road }) => road.at.some(({ failed }) => failed)), finished: this.#finished.all,
      usual: this.#took.toSorted((a, b) => a - b)[Math.floor(this.#took.length / 2)] ?? 0,
      since: steps.reduce((first, { waiting, blocker }) => (waiting && blocker ? Math.min(first || Infinity, blocker.since) : first), 0),
      trend: { underWay: this.#underWay.values, stuck: stopped.values, late: this.#late.values, finished: this.#finished.values },
      clock: { start: this.clock.start, step: this.clock.step },
      steps,
    };
  }
  get lost(): Named[] {
    const lost = this.open.flatMap(({ key, account, road }) => { const place = road.at.find(({ failed }) => failed) ?? road.at.find(({ late, state, kind }) => late || (state !== "scheduled" && this.#blocked(kind))); return place ? [{ key, account, road: { at: [place], ended: 0 } }] : []; });
    return lost.toSorted((a, b) => a.road.at[0]!.since - b.road.at[0]!.since).slice(0, FEW_LOST).map((one) => withName(this.process, one));
  }
  #step(step: Step, stage: number): StepNow {
    const here = this.open.flatMap(({ road }) => road.at.filter(({ kind, state }) => kind === step.kind && state !== "scheduled"));
    const waiting = here.filter(({ failed }) => !failed);
    const passed = this.#passed.get(step.kind)!;
    return { kind: step.kind, label: step.label, stage, provider: Boolean(step.provider), limit: this.#limit(step.kind), waiting: waiting.length, oldest: waiting.length ? this.#slots.start + this.#slots.step * this.#slots.count - waiting.reduce((first, { since }) => Math.min(first, since), Infinity) : 0, late: count(waiting, ({ late }) => late), failed: here.length - waiting.length, blocker: this.#blocked(step.kind), passed: passed.values, through: passed.all, usual: this.queues.get(step.kind)?.usual ?? 0, failedAt: here.reduce((last, { failed, since }) => (failed ? Math.max(last, since) : last), 0) };
  }
}

/** With what somebody looks for, the things that carry it too, over or not. */
async function summaryOf(process: Process, clock: Clock, runs: readonly OpenRun[], queues: ReadonlyMap<string, Queue>, wanted: string | undefined) {
  const summary = new Summary(process, queues, clock);
  const { straight, others } = await thingsOf(process, clock.scope, runs, clock, wanted);
  summary.addStraight(straight);
  const found: Named[] = straight.found.map(([ended, key, account]) => withName(process, { key, account, road: { at: [], ended } }));
  for await (const things of others) {
    summary.add(things);
    if (wanted !== undefined) for (const one of things) found.push(withName(process, one));
  }
  return { process, summary, found: found.filter(({ name, customer }) => `${name} ${customer}`.toLowerCase().includes(wanted ?? "")) };
}

/** The processes of the app, the ones that do not move first. With `q`, the things that carry it too. */
export async function processBoard(input: ScopeInput & { q?: string }, by: Actor) {
  const clock = clockOf(input, POINTS);
  const [{ queues, runs }, flows] = await Promise.all([readQueues(input, "", FOLLOWED), flowBoard(input, by), loadPeople()]);
  const byId = new Map(queues.map((queue) => [queue.id, queue]));
  const wanted = input.q?.trim().toLowerCase() ?? "";
  const walked = await Promise.all(followed().map((process) => summaryOf(process, clock, runs, byId, wanted.length < 2 ? undefined : wanted)));
  const processes = [...walked.map(({ summary }) => summary.now), ...flows];
  const found = walked.flatMap(({ process, found: its }) => its.toSorted((a, b) => Number(a.road.ended > 0) - Number(b.road.ended > 0) || Number(b.name.startsWith(wanted)) - Number(a.name.startsWith(wanted))).slice(0, FEW).map((one) => ({ process: process.id, title: process.title, ...briefly(process, one) })));
  found.sort((a, b) => Number(!a.step) - Number(!b.step));
  const lost = walked.flatMap(({ process, summary }) => summary.lost.map((one) => ({ process: process.id, title: process.title, ...briefly(process, one) })));
  return { now: input.to, processes: processes.toSorted((a, b) => rank(b) - rank(a) || b.late - a.late || b.underWay - a.underWay || b.finished - a.finished), found, /** Of each, the first few that gave up or are late, the longest there first. */ lost };
}
/** Blocked now, then given up. */
const rank = ({ since, stuck }: ProcessNow) => (since ? 1e9 : 0) + stuck;
const FEW = 12;
const FEW_LOST = 4;
const SHOWN = 60;

type Named = Pick<Thing, "key" | "account"> & { road: Pick<Road, "at" | "ended">; name: string; customer: string };
const withName = (process: Process, { key, account, road }: Omit<Named, "name" | "customer">): Named => ({ key, account, road, name: shortKey(process, key), customer: accountName(account) });
/** One that is through, or found. `ended`: the word for what ended it before its last step. */
type Over = { key: string; name: string; customer: string; thing: ThingId | null; step: string; failed: boolean; at: number; ended?: string };
/** Where one is, for a list of those that were found. */
function briefly(process: Process, { key, name, customer, road }: Named): Over {
  const [place] = road.at;
  return { key, name, customer, thing: thingOf(key), step: place ? (stagesOf(process).flat().find(({ kind }) => kind === place.kind)?.label ?? "") : "", failed: place?.failed ?? false, at: road.ended || (place?.since ?? 0) };
}

export function processOf(id: string) {
  const process = followed().find((one) => one.id === id);
  if (!process) throw new HttpError(404, "This flow is not defined any more.");
  return process;
}
/** Its steps in order, each with the stage it is in: those of one stage run side by side. */
export const stepsOf = (process: Process) => stagesOf(process).flatMap((stage, i) => stage.map((step) => ({ step, stage: i, limit: limitOf(step) })));
/** "order:order_7781" is 7781: the process already says what it is. */
export function shortKey({ keyPrefix = "", subject }: Pick<Process, "keyPrefix" | "subject">, key: string) {
  const id = keyPrefix && key.startsWith(keyPrefix) ? key.slice(keyPrefix.length) : key;
  return id.length > subject.length + 1 && id.startsWith(`${subject}_`) ? id.slice(subject.length + 1) : id;
}

export const here = () => definitionsOf(projectHere() ?? DEFAULT_PROJECT).manifest;
export type ThingId = { entity: string; id: string };
/** What this key or this field names, when the project describes it as one of its things. */
export function thingOf(value: string, attribute = "task.key"): ThingId | null {
  for (const [entity, definition] of Object.entries(here().entities))
    for (const place of placesOf(definition)) {
      const id = place.attribute === attribute ? idIn(place, value) : undefined;
      if (id) return { entity, id };
    }
  return null;
}

export type Waiting = { key: string; name: string; customer: string; thing: ThingId | null; since: number; late: boolean; state: Road["at"][number]["state"]; /** Of one that failed: what its error says. */ why: string; /** Its last try. Null when none is known. */ last: { at: number; took: number | null; trace: string; /** "" when it is not known. */ issue: string } | null };
/** `causes`: what those that failed died of, the most first, counted on all of them. */
export type StepFile = StepNow & { waits: Waiting[]; causes: { why: string; count: number }[] };
const withCauses = (all: readonly Waiting[]) => ({ waits: all.slice(0, SHOWN), causes: [...Map.groupBy(all.filter(({ state }) => state === "failed"), ({ why }) => why)].map(([why, those]) => ({ why, count: those.length })).toSorted((a, b) => b.count - a.count) });

/** One process: the same as on the board, and at each step those that are there, the first come first. */
export async function processFile(input: ScopeInput & { id: string; q?: string; /** Those that are through too, the newest first. */ over?: boolean }, by: Actor) {
  if (!followed().some(({ id }) => id === input.id)) return flowFile(input, by);
  await loadPeople();
  const process = processOf(input.id);
  const clock = clockOf(input, POINTS);
  const { queues, runs } = await readQueues(input, "", FOLLOWED);
  const wanted = input.q?.trim().toLowerCase() ?? "";
  const looks = Boolean(wanted) || input.over;
  const { summary, found } = await summaryOf(process, clock, runs, new Map(queues.map((queue) => [queue.id, queue])), looks ? wanted : undefined);
  const now = summary.now;
  const open = wanted ? found.filter(({ road }) => !road.ended) : summary.open.map((one) => withName(process, one));
  const waits = now.steps.map((step) => {
    const all = open
      .flatMap(({ key, name, customer, road }) => road.at.filter((place) => place.kind === step.kind && (!place.failed || place.since >= clock.scope.from)).map(({ since, late, state, code, failed, run }) => ({ key, name, customer, thing: thingOf(key), since, late, state, why: failed ? code : "", run })))
      .toSorted((a, b) => ORDER[a.state] - ORDER[b.state] || a.since - b.since);
    return { step, all };
  });
  const tries = await lastTries(waits.flatMap(({ all }) => all.slice(0, SHOWN).map(({ run }) => run).filter(Boolean)), clock.scope);
  return {
    now: input.to,
    process: now,
    /** What one of them is called: "order". */
    one: process.subject,
    steps: waits.map(({ step, all }): StepFile => ({ ...step, ...withCauses(all.map(({ run, ...one }): Waiting => ({ ...one, last: tries.get(run) ?? null }))) })),
    /** Those that are through, for someone who looks at them: in the period, or whenever that was for one that is searched. */
    finished: looks ? found.filter(({ road }) => road.ended && (wanted || road.ended >= clock.scope.from)).toSorted((a, b) => b.road.ended - a.road.ended).slice(0, SHOWN).map((one) => briefly(process, one)) : [],
    code: await codeOf(process, input.env),
    /** Its name in a question. Null: it is worked out of the runs, and no question reads that. */
    from: null,
  };
}
export type ProcessFile = Omit<Awaited<ReturnType<typeof processFile>>, "from"> & { from: string | null };
/** When each of these runs was last tried, how long that took, its trace, and the issue it is one of. */
async function lastTries(runs: string[], { env, to }: Pick<Clock["scope"], "env" | "to">) {
  const rows = runs.length ? await query<NonNullable<Waiting["last"]> & { run: string }>(`SELECT TaskId AS run, toUnixTimestamp64Milli(max(toDateTime64(Timestamp, 3))) AS at, ${LAST_TOOK} AS took, argMax(TraceId, Timestamp) AS trace, argMax(Fingerprint, Timestamp) AS issue FROM logs WHERE Environment = {env:String} AND Timestamp >= toDateTime64({from:String}, 3) AND Timestamp <= toDateTime64({to:String}, 3) AND Kind = 'task' AND TaskId IN {runs:Array(String)} GROUP BY TaskId`, { params: { env, from: dt(to - LOOK_BACK), to: dt(to), runs } }) : [];
  return new Map(rows.map(({ run, ...last }) => [run, last]));
}
const ORDER: Record<Waiting["state"], number> = { held: 0, waiting: 0, missing: 0, running: 0, failed: 1, scheduled: 2 };

/** The lines that define it. */
export async function codeOf({ file, id }: { file: string; id: string }, env: string) {
  // One written as a flow is in the app's own repository, at "vigie/orders.ts:12". The line may have moved since, its id has not.
  const [, own] = file.match(/^(.+):\d+$/) ?? [];
  // Whoever applies definitions writes where they are. Up from a folder is out of it, and up from a repository is into another one.
  if (file.split("/").includes("..")) return null;
  const found = own ? await fileOf(own, readsFolder() ? null : await releaseNow(env)) : { path: file, text: (await localFile(config.definitionsDir, file)) ?? "" };
  return found && definitionIn(found, id);
}
/** The definition with this id, from the line it begins on to the one that closes it. */
export function definitionIn({ path, text }: { path: string; text: string }, id: string) {
  const at = text.search(new RegExp(`(?:\\bflow\\(\\s*|\\bid:\\s*)["'\`]${RegExp.escape(id)}["'\`]`));
  if (at < 0) return null;
  const lines = text.split("\n");
  const named = text.slice(0, at).split("\n").length - 1;
  const from = Math.max(0, lines.findLastIndex((line, i) => i <= named && /^\S/.test(line)));
  const to = lines.findIndex((line, i) => i >= from && (i === from ? /\);?\s*$/ : /^[)\]}]/).test(line));
  return { path, from: from + 1, lines: lines.slice(from, to < 0 ? undefined : to + 1) };
}
export const releaseNow = async (env: string) => (await query<{ version: string }>("SELECT toString(argMax(ServiceVersion, Timestamp)) AS version FROM logs WHERE Environment = {env:String} AND Timestamp >= now() - INTERVAL 7 DAY AND match(ServiceVersion, '^[0-9a-f]{7,40}$')", { params: { env } }))[0]?.version;

// ── Flows: the same, followed by signals and applied with `vigie apply` ──────────────────────────────────────────────

export const moment = ({ env, from, to }: ScopeInput) => ({ env, from: from ?? (to ?? Date.now()) - DAY, to: to ?? Date.now() });
/** What is still under way counts from a week back, whatever the period: one that waits since yesterday is late this hour too. */
const underWay = (input: ScopeInput) => { const at = moment(input); return { ...at, since: at.to - LOOK_BACK }; };
const flowBoard = async (input: ScopeInput, by: Actor) => (await flowsNow(projectHere() ?? DEFAULT_PROJECT, underWay(input), by, ({ jobs }) => !jobs, clockOf(input, POINTS))).map((flow) => flowAsProcess(flow, clockOf(input, POINTS)));

export function flowAsProcess(flow: FlowNow, { start, step }: Pick<Clock, "start" | "step"> = { start: 0, step: 0 }): ProcessNow {
  const definition = flowsIn(here())[flow.id]!;
  return {
    id: flow.id, title: flow.title, noun: "", one: "", began: flow.started, underWay: flow.running + flow.stuck + flow.failed, stuck: flow.failed, late: flow.stuck, failed: flow.failed, finished: flow.done, ...(flow.ended && { ended: flow.ended }), ...(flow.tooMany && { tooMany: true as const }), usual: flow.usual ?? 0, since: 0, trend: null, clock: { start, step },
    // The first is what begins it: nothing ever waits there, and the definition does not count it among its steps.
    steps: flow.steps.slice(1).map((step, i): StepNow => ({ kind: definition.steps[i]!.name, label: step.name, stage: i, provider: false, limit: limitOf({ expectWithin: withinOf(definition.steps[i]!.within) }), waiting: step.running + step.stuck, oldest: 0, late: step.stuck, failed: step.failed, blocker: null, passed: step.passed, through: step.reached, usual: 0, failedAt: 0, on: definition.steps[i]!.on.from })),
  };
}
const momentOf = (at: unknown) => (typeof at === "number" ? at : Date.parse(String(at)));
const withinOf = (within: DeadlineJson | undefined) => (typeof within === "object" ? within.default : within);

async function flowFile(input: ScopeInput & { id: string; q?: string; over?: boolean }, by: Actor) {
  const project = projectHere() ?? DEFAULT_PROJECT;
  const clock = clockOf(input, POINTS);
  const flow = await flowNow(project, input.id, underWay(input), by, clock);
  if (!flow) throw new HttpError(404, "This flow is not defined any more.");
  const definition = flowsIn(here())[input.id]!;
  const { field } = definition;
  const now = flowAsProcess(flow, clock);
  const [answered, through] = await Promise.all([
    asked("rows", { from: definition.from, where: [{ state: ["running", "stuck", "failed"] }], rows: [definition.by, "state", "step", "waited", "why"], limit: 1_000 }, boundsOf(project, underWay(input), by)),
    // Those that are over are read once somebody looks at them.
    input.over || input.q ? asked("rows", { from: definition.from, where: [{ state: definition.ends ? ["done", "ended"] : "done" }], rows: [definition.by, "state", "why", definition.took], limit: 1_000 }, boundsOf(project, underWay(input), by)) : null,
  ]);
  const rows = answered?.rows ?? [];
  const wanted = input.q?.trim().toLowerCase() ?? "";
  const waits = rows.map((row) => {
    const key = String(row[definition.by] ?? "");
    const thing = thingOf(key, field);
    return { step: waitsFor(definition, String(row.step)), key, name: thing?.id ?? key, customer: "", thing, since: input.to! - Number(row.waited), late: row.state === "stuck", state: row.state === "failed" ? "failed" as const : "missing" as const, why: String(row.why ?? ""), last: null };
  }).filter(({ key }) => key.toLowerCase().includes(wanted)).toSorted((a, b) => ORDER[a.state] - ORDER[b.state] || a.since - b.since);
  const over = (through?.rows ?? []).map((row): Over => {
    const key = String(row[definition.by] ?? "");
    const thing = thingOf(key, field);
    return { key, name: thing?.id ?? key, customer: "", thing, step: "", failed: false, at: momentOf(row.at) + Number(row[definition.took]), ...(row.state === "ended" && { ended: String(row.why ?? "") }) };
  }).filter(({ key }) => key.toLowerCase().includes(wanted)).toSorted((a, b) => b.at - a.at).slice(0, SHOWN);
  return { now: input.to, process: now, one: "", steps: now.steps.map((step): StepFile => { const at = waits.filter(({ step: name }) => name === step.kind); return { ...step, oldest: at[0] ? input.to! - at[0].since : 0, ...withCauses(at.map(({ step: _, ...one }) => one)) }; }), finished: over, code: await codeOf({ file: definitionsOf(project).places[`flows/${input.id}`] ?? "", id: input.id }, moment(input).env), from: definition.from };
}
