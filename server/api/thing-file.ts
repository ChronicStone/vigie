import type { FlowJson } from "../../sdk/json/index.ts";
import type { Blocker } from "../answers/blocked.ts";
import type { Place } from "../answers/road.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { placesOf, seenLately } from "../definitions/one.ts";
import { boundsOf } from "../definitions/show.ts";
import { flowNow, flowsIn, type FlowSeen, spoken, waitsFor } from "../definitions/flows.ts";
import { followed, jobIn } from "../definitions/followed.ts";
import { accountName, loadPeople } from "../lib/appdb.ts";
import { query } from "../lib/clickhouse.ts";
import { asked } from "../definitions/asked.ts";
import { DAY } from "./clock.ts";
import { type ThingPage, thingPage } from "./definitions.ts";
import { type Actor, dt, HttpError, scopeOf } from "./http.ts";
import { projectHere } from "./place.ts";
import { codeOf, flowAsProcess, here, processOf, shortKey, stepsOf, thingOf } from "./process-board.ts";
import { FOLLOWED, readQueues } from "./queues.ts";
import { thingOfKey } from "./things.ts";

export type RoadStep = {
  kind: string; label: string; provider: boolean; limit: number;
  state: "done" | "skipped" | "ahead" | Place["state"];
  /** 0 when it has not started, or when only that it is over is known. */
  from: number;
  /** 0 while it is there. */
  to: number;
  late: boolean; run: string; code: string;
  /** The switch that holds it there. */
  off?: string;
  /** Where the definition asks for it. */
  source: { path: string; from: number; text: string } | null;
};
export type RoadFile = {
  process: { id: string; title: string; noun: string };
  key: string; name: string; customer: string;
  /** Whose it is, to open them. Empty when it is not known. */
  account: string;
  now: number; began: number; ended: number;
  steps: RoadStep[];
  /** The step it is at, by its place in the list. The last one when it is through. */
  at: number;
  /** How many came to this step after it. */
  behind: number;
  /** Who holds the queue of the step it is at. */
  blocker: Blocker | null;
};
type Asked = { env: string; from: number; to: number };

/** The page of one thing: its road through the steps of a process, and what the app says it is. Either can be all there is. */
export async function thingFile(input: Asked & ({ process: string; key: string } | { entity: string; id: string }), by: Actor): Promise<{ road: RoadFile | null; thing: ThingPage | null }> {
  if ("entity" in input) {
    const unknown = (error: unknown) => (error instanceof HttpError && error.status === 404 ? null : Promise.reject(error));
    const [thing, road] = await Promise.all([thingPage(input, by).catch(unknown), roadOfThing(input, by)]);
    if (!road && !thing?.events.length && (!thing || thing.from === "events")) {
      const meant = await theOneMeant(input);
      if (meant) return thingFile({ ...input, id: meant }, by);
    }
    if (!thing) throw new HttpError(404, `No ${spoken(input.entity).toLowerCase()} has the id ${input.id}.`);
    const flow = road && flowsIn(here())[road.process.id];
    if (road && flow) withOpenRun(road, flow, thing);
    return { thing, road };
  }
  const flow = flowsIn(here())[input.process];
  const about = followed().some(({ id }) => id === input.process) ? thingOf(input.key) : flow ? thingOf(input.key, flow.field) : null;
  const [road, thing] = await Promise.all([roadOf(input, by), about ? thingPage({ ...input, ...about }, by) : null]);
  if (road && flow && thing) withOpenRun(road, flow, thing);
  if (!road && !thing) throw new HttpError(404, "Nothing by this id in 30 days.");
  return { road, thing };
}

/** Somebody writes the number they know, 7781, and the app calls it order_7781. Only when it can be no other. */
async function theOneMeant({ entity, id, env, to }: Asked & { entity: string; id: string }) {
  const seen = await seenLately(here().entities[entity]!, { env, from: to - 30 * DAY, to }, 50, id);
  const ends = seen.filter((one) => one.id.length > id.length && one.id.endsWith(id) && !/[a-z0-9]$/i.test(one.id.slice(0, -id.length)));
  return ends.length === 1 ? ends[0]!.id : undefined;
}

/** The step it waits for has not happened. The run that should make it happen is known when the step is a job. */
function withOpenRun(road: RoadFile, flow: FlowJson, { events }: ThingPage) {
  const step = road.steps[road.at];
  const on = flow.steps[road.at]?.on;
  if (!step || !on || step.run || road.ended || flow.jobs) return;
  const job = jobIn(on, here()) ?? jobKeyed(on.from);
  const run = job && (events.find((event) => event.open && event.job === job) ?? events.find((event) => event.job === job && event.outcome === "failed"));
  if (run) step.run = run.task;
}

/** The flow it stands in. An order goes through several: the one that is not over says more than one that is, then the one that failed or waits, then the longest. */
async function roadOfThing({ entity, id, ...asked }: Asked & { entity: string; id: string }, by: Actor) {
  const { entities } = here();
  const places = placesOf(entities[entity]!);
  const keys = places.flatMap(({ attribute, before, after }) => (attribute === "task.key" ? [before + id + after] : []));
  const within = [
    ...followed().flatMap(({ id: process, keyPrefix }) => keys.filter((key) => keyPrefix && key.startsWith(keyPrefix)).map((key) => ({ process, key }))),
    ...Object.entries(flowsIn(here())).flatMap(([process, flow]) => { const place = flow.jobs ? undefined : places.find(({ attribute }) => attribute === flow.field); return place ? [{ process, key: place.before + id + place.after }] : []; }),
  ];
  const roads = (await Promise.all(within.map((one) => roadOf({ ...asked, ...one }, by)))).filter((road) => road !== null);
  return roads.toSorted((a, b) => Number(a.ended > 0) - Number(b.ended > 0) || Number(isWrong(b)) - Number(isWrong(a)) || b.steps.length - a.steps.length)[0] ?? null;
}
const isWrong = ({ steps, at }: RoadFile) => { const step = steps[at]; return step !== undefined && (step.state === "held" || step.state === "failed" || step.late); };

async function roadOf({ process: id, key, env, to }: Asked & { process: string; key: string }, by: Actor): Promise<RoadFile | null> {
  if (!followed().some((process) => process.id === id)) return flowRoad({ id, key, env, to }, by);
  const process = processOf(id);
  const scope = scopeOf({ env, from: to - 30 * DAY, to });
  const [{ runs, queues, depths }, code] = await Promise.all([readQueues({ env, from: to - 3_600_000, to }, "", FOLLOWED), codeOf(process, env), loadPeople()]);
  const one = await thingOfKey(process, scope, runs, key);
  if (!one) return null;
  const { road, seen } = one;
  const flat = stepsOf(process);
  const reached = Math.max(-1, ...flat.flatMap(({ step, stage }) => (road.passed.some(({ kind }) => kind === step.kind) || road.at.some(({ kind }) => kind === step.kind) ? [stage] : [])));
  const steps = flat.flatMap(({ step, stage, limit }): RoadStep[] => {
    const base = { kind: step.kind, label: step.label, provider: Boolean(step.provider), limit, source: linesOf(code, step.kind, step.label) };
    const [place, passed, did] = [road.at.find(({ kind }) => kind === step.kind), road.passed.find(({ kind }) => kind === step.kind), seen.get(step.kind)];
    if (place) return [{ ...base, state: place.state, from: place.since, to: place.failed ? place.since : 0, late: place.late, run: place.run, code: place.code, off: runs.find(({ id }) => id === place.run)?.heldBy ?? "" }];
    if (passed) return [{ ...base, state: did?.done ? "done" : "skipped", from: passed.from, to: passed.to, late: false, run: did?.run ?? "", code: did?.code ?? "" }];
    // One that may not come, and did not before the next ones began, is not one of its steps. Beside those of now, it still can.
    return step.optional && (stage < reached || road.ended) ? [] : [{ ...base, state: "ahead", from: 0, to: 0, late: false, run: "", code: "" }];
  });
  const at = Math.max(0, steps.findIndex(({ state }) => !["done", "skipped", "ahead"].includes(state)));
  const place = road.at.find(({ kind }) => kind === steps[at]?.kind);
  return {
    process: { id, title: process.title, noun: process.subject }, key, name: shortKey(process, key), customer: accountName(one.account), account: one.account ?? "",
    now: to, began: road.began, ended: road.ended, steps, at: road.ended ? steps.length - 1 : at,
    // Once it has the slot every other one waits for it, whichever came first.
    behind: place ? Math.max(0, (depths.get(place.kind)?.waiting ?? 0) - (place.state === "held" || place.state === "running" ? 0 : runs.filter((run) => run.kind === place.kind && run.state === "waiting" && (run.id === place.run || run.since < place.since)).length)) : 0,
    blocker: place && !place.failed ? (queues.find((queue) => queue.id === place.kind)?.blocker ?? null) : null,
  };
}

/** The lines of the definition that ask for a step. */
export function linesOf(code: Awaited<ReturnType<typeof codeOf>>, kind: string, label: string) {
  if (!code) return null;
  // By the name of its job, by its class, or by the name of the step.
  const at = [(line: string) => line.includes(`"${kind}"`) || line.includes(`'${kind}'`), (line: string) => new RegExp(`(?:\\bon|^\\s*["']?[\\w-]+["']?):\\s*${RegExp.escape(kind)}\\b`).test(line), (line: string) => spoken(line.match(/^\s*["']?([\w-]+)["']?:\s*\{/)?.[1] ?? "") === label].map((is) => code.lines.findIndex(is)).find((i) => i >= 0);
  if (at === undefined) return null;
  const indent = code.lines[at]!.search(/\S/);
  const end = code.lines.findIndex((line, i) => i >= at && /[)}\]]\s*,?;?\s*$/.test(line) && line.search(/\S/) <= indent);
  const lines = code.lines.slice(at, Math.max(at, end) + 1);
  const margin = Math.min(...lines.map((line) => line.search(/\S/)).filter((indent) => indent >= 0));
  return { path: code.path, from: code.from + at, text: lines.map((line) => line.slice(margin)).join("\n") };
}

const jobKeyed = (key: string) => (key.startsWith("job:") ? key.slice("job:".length) : undefined);
/** The run of a job that ended at that very moment is the one that did it. */
async function cameTo({ env }: { env: string }, steps: readonly { job?: string; at: unknown }[]): Promise<({ at: number; run: string } | undefined)[]> {
  const times = steps.map(({ at }) => (at === null || at === undefined ? 0 : typeof at === "number" ? at : Date.parse(String(at))));
  const jobs = steps.flatMap(({ job }, i) => (job && times[i] ? [job] : []));
  const runs = jobs.length ? await query<{ kind: string; run: string; at: number }>("SELECT toString(TaskKind) AS kind, TaskId AS run, toUnixTimestamp64Milli(toDateTime64(Timestamp, 3)) AS at FROM logs WHERE Environment = {env:String} AND Kind = 'task' AND TaskKind IN {jobs:Array(String)} AND toString(toUnixTimestamp64Milli(toDateTime64(Timestamp, 3))) IN {times:Array(String)} AND Timestamp >= fromUnixTimestamp64Milli({from:Int64}) AND Timestamp <= fromUnixTimestamp64Milli({to:Int64})", { params: { env, jobs, times: times.filter(Boolean), from: Math.min(...times.filter(Boolean)) - 1, to: Math.max(...times) + 1 } }) : [];
  return steps.map(({ job }, i) => (times[i] ? { at: times[i], run: runs.find(({ kind, at }) => kind === job && at === times[i])?.run ?? "" } : undefined));
}

/** When each step of a flow happened to this one, and the run that did it. */
async function passedOf(project: string, moment: { env: string; from: number; to: number }, by: Actor, { by: field, steps, from, says }: FlowSeen, key: string): Promise<({ at: number; run: string } | undefined)[]> {
  if (says === "came to") return cameTo(moment, await asked("rows", { from, where: [{ [field]: key }], rows: steps.map(({ name }) => `at.${name}`), limit: 1 }, boundsOf(project, moment, by)).then((said) => steps.map(({ name, on }) => ({ job: jobIn(on, here()) ?? jobKeyed(on.from), at: said?.rows[0]?.[`at.${name}`] }))));
  const found = await Promise.all(steps.map(async ({ on }) => {
    const said = await asked("rows", { ...on, where: [...(on.where ?? []), { [field]: key }], rows: [field], limit: 1 }, boundsOf(project, moment, by));
    const [row] = said?.rows ?? [];
    return row && { at: Number(row.at), trace: String(row.trace ?? "") };
  }));
  const traces = found.flatMap((one) => one?.trace || []);
  const runs = traces.length ? await query<{ trace: string; run: string; at: number }>(
    "SELECT TraceId AS trace, TaskId AS run, toUnixTimestamp64Milli(toDateTime64(max(Timestamp), 3)) AS at FROM logs WHERE Environment = {env:String} AND Timestamp >= {from:DateTime64(3)} AND Timestamp <= {to:DateTime64(3)} AND TraceId IN {traces:Array(String)} AND Kind = 'task' AND TaskId != '' GROUP BY trace, run",
    { params: { env: moment.env, from: dt(moment.from), to: dt(moment.to), traces } },
  ) : [];
  // One trace can hold several runs: the one that ended when the step was over is the one that did it.
  return found.map((one) => one && { at: one.at, run: runs.filter(({ trace }) => trace === one.trace).toSorted((a, b) => Math.abs(a.at - one.at) - Math.abs(b.at - one.at))[0]?.run ?? "" });
}

/** A flow says where the thing is. When it left the steps before is asked of each of them. */
async function flowRoad({ id, key, env, to }: { id: string; key: string; env: string; to: number }, by: Actor): Promise<RoadFile | null> {
  const flow = flowsIn(here())[id];
  if (!flow) return null;
  const project = projectHere() ?? DEFAULT_PROJECT;
  const moment = { env, from: to - 30 * DAY, to };
  const [now, found] = await Promise.all([flowNow(project, id, moment, by), asked("rows", { from: flow.from, where: [{ [flow.by]: key }], rows: [flow.by, "state", "step", "waited", flow.took], limit: 1 }, boundsOf(project, moment, by))]);
  const [row] = found?.rows ?? [];
  if (!now || !row) return null;
  const { title, steps } = flowAsProcess(now);
  const [state, began] = [String(row.state), Number(row.at)];
  const passed = await passedOf(project, { env, from: began - 1_000, to }, by, flow, key);
  const ended = state === "done" ? began + Number(row[flow.took]) : 0;
  const reached = steps.findIndex(({ kind }) => kind === waitsFor(flow, String(row.step)));
  const here_ = ended ? steps.length - 1 : Math.max(0, reached);
  return {
    process: { id, title, noun: "" }, key, name: thingOf(key, flow.field)?.id ?? key, customer: "", account: "", now: to, began, ended, at: here_, behind: 0, blocker: null,
    steps: steps.map((step, i): RoadStep => {
      const there = !ended && i === here_;
      const before = i ? (passed[i - 1]?.at ?? 0) : began;
      // The page asks up to a moment ago and its wait counts to now, so it could have come here before it left the last step.
      return { kind: step.kind, label: step.label, provider: false, limit: step.limit, source: null, run: passed[i]?.run ?? "", code: "", late: there && state === "stuck", state: ended || i < here_ ? "done" : there ? (state === "failed" ? "failed" : "missing") : "ahead", from: there ? Math.max(before, to - Number(row.waited)) : ended || i < here_ ? before : 0, to: ended || i < here_ ? (passed[i]?.at ?? 0) : 0 };
    }),
  };
}
