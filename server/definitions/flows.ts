import { type AppStepJson, type FlowJson, type Labels, type ManifestJson } from "../../sdk/json/index.ts";
import { type Clock } from "../api/clock.ts";
import { type Actor } from "../api/http.ts";
import { areTooMany } from "../query/went.ts";
import { asked } from "./asked.ts";
import { type Moment } from "./one.ts";
import { boundsOf } from "./show.ts";
import { definitionsOf } from "./store.ts";
import { type Journey, type Understood } from "./understood.ts";

export type FlowStep = { name: string; /** How many got to it. */ reached: number; running: number; stuck: number; failed: number; /** How many of those that began at each moment got to it. Null: not asked. */ passed: number[] | null };
export type FlowNow = {
  id: string;
  title: string;
  /** The field whose value names the thing it follows. */
  by: string;
  started: number;
  done: number;
  running: number;
  stuck: number;
  failed: number;
  /** Those that something ended before the last step, by its word. Null when nothing ends this flow. */
  ended: { as: string; count: number }[] | null;
  /** Too many in the period to look for those that began again. */
  tooMany: boolean;
  /** Half of those that ended took less, in milliseconds. Null when none ended. */
  usual: number | null;
  steps: FlowStep[];
};

export const spoken = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replace(/[-_.]/g, " ");

/** What an entity, or the first step that says it, has its id under. A page shows the same thing by it. */
const heldIn = ({ ids, steps }: Journey) => { const [id] = ids ?? []; const said = steps.flatMap(({ id }) => id ?? []).find((part) => typeof part !== "string"); return (typeof id === "string" ? id : id?.in) ?? (typeof said === "object" ? said.ref : "id"); };
/** A flow as the pages know it, and the question it is asked by. Those of visits are not here: nothing of them waits. */
export type FlowSeen = FlowJson & { /** Its name in a question. */ from: string; /** The attribute that carries its id. */ field: string; /** The words of what ends it, before its last step. */ ends?: readonly string[]; /** What it says of the step: the one it waits for, or the last one it came to. */ says: "waits for" | "came to"; took: "took" | "duration" };
export function flowsIn({ flows, signals, journeys = {} }: Pick<ManifestJson, "flows" | "signals"> & Partial<Pick<Understood, "journeys">>): Record<string, FlowSeen> {
  const before = Object.entries(flows).map(([id, flow]): [string, FlowSeen] => { const field = signals[flow.start.from]?.fields[flow.by]; return [id, { ...flow, from: id, field: (field && "attribute" in field && field.attribute) || flow.by, says: "waits for", took: "took" }]; });
  const now = Object.entries(journeys).filter(([key, { follow }]) => typeof follow !== "string" && !Object.hasOwn(flows, key.slice("flow:".length))).map(([key, journey]): [string, FlowSeen] => {
    const on = ({ on: { key, only }, where }: AppStepJson) => { const narrowed = [only, where].filter((each) => each !== undefined); return { from: key, ...(narrowed.length && { where: narrowed }) }; };
    const [first, ...rest] = journey.steps;
    return [key.slice("flow:".length), { by: "id", start: on(first!), title: journey.label, from: key, field: heldIn(journey), says: "came to", took: "duration", ...(journey.ends && { ends: journey.ends.map(({ as }) => as) }), steps: rest.map((step) => ({ name: step.name, title: step.label, on: on(step), ...(step.within && { within: step.within }), ...(step.optional && { optional: true }), ...(step.beside && { beside: true }) })) }];
  });
  return Object.fromEntries([...before, ...now]);
}
/** The step it waits for, by name: after the last one it came to, the next that has to happen. */
export function waitsFor({ says, steps }: FlowSeen, step: string): string {
  if (says === "waits for") return step;
  const after = steps.slice(steps.findIndex(({ name }) => name === step) + 1);
  return (after.find(({ optional }) => !optional) ?? after[0] ?? steps.at(-1)!).name;
}

/** Where the things a flow follows are, step by step, for those that began in the period. With `since`, for those that were under way in it. With `clock`, moment by moment as well. */
export async function flowNow(project: string, id: string, moment: Moment, by: Actor, clock?: Pick<Clock, "start" | "step" | "count">): Promise<FlowNow | null> {
  const { manifest } = definitionsOf(project);
  const flows = flowsIn(manifest);
  if (!Object.hasOwn(flows, id)) return null;
  const flow = flows[id]!;
  const bounds = boundsOf(project, moment, by);
  const [places, took, came, ends] = await Promise.all([
    asked("groups", { from: flow.from, measure: "count", by: ["state", "step"], top: 200 }, bounds),
    asked("one", { from: flow.from, where: [{ state: "done" }], measure: { p50: flow.took } }, bounds),
    clock && asked("time", { from: flow.from, measure: "count", by: ["state", "step"], top: 200, over: `${clock.step / 60_000}m` }, bounds),
    flow.ends && asked("groups", { from: flow.from, where: [{ state: "ended" }], measure: "count", by: ["why"], top: 50 }, bounds),
  ]);
  const groups = places?.groups ?? [];
  const count = (state?: string, step?: string) => groups.reduce((sum, { by: at, value }) => sum + ((!state || at.state === state) && (!step || (at.state !== "done" && waitsFor(flow, String(at.step)) === step)) ? (value ?? 0) : 0), 0);
  const started = count();
  // One that waits for a step has been through all those before it.
  let left = started;
  const at = (test: (by: Labels) => boolean) => {
    const values = new Array<number>(clock!.count).fill(0);
    for (const { by: held, points } of came?.series ?? []) if (test(held)) for (const { at, value } of points) { const slot = Math.round((at - clock!.start) / clock!.step); if (slot in values) values[slot]! += value ?? 0; }
    return values;
  };
  let going = clock && at(() => true);
  const steps = flow.steps.map(({ name, title }): FlowStep => {
    const [running, stuck, failed] = [count("running", name), count("stuck", name), count("failed", name)];
    // Those that were ended go no further either, and nobody waits for them.
    left -= running + stuck + failed + count("ended", name);
    if (going) { const here = at((by) => by.state !== "done" && waitsFor(flow, String(by.step)) === name); going = going.map((n, i) => Math.max(0, n - here[i]!)); }
    return { name: title ?? spoken(name), reached: Math.max(0, left), running, stuck, failed, passed: going ?? null };
  });
  // What begins it is a step as well: it says how many there are to follow.
  const begins = flow.says === "came to" ? manifest.journeys[flow.from]!.steps[0]! : undefined;
  const first = begins ? (begins.label ?? spoken(begins.name)) : Object.hasOwn(manifest.signals, flow.start.from) ? manifest.signals[flow.start.from]!.title : undefined;
  steps.unshift({ name: first ?? spoken(flow.start.from), reached: started, running: 0, stuck: 0, failed: 0, passed: clock ? at(() => true) : null });
  return { id, title: flow.title ?? spoken(id), by: flow.by, started, done: count("done"), running: count("running"), stuck: count("stuck"), failed: count("failed"), tooMany: areTooMany(flow.from, bounds), ended: flow.ends ? flow.ends.flatMap((as) => { const n = ends?.groups.find(({ by }) => by.why === as)?.value ?? 0; return n ? [{ as, count: n }] : []; }) : null, usual: took?.value ?? null, steps };
}

export const flowsNow = async (project: string, moment: Moment, by: Actor, which: (flow: FlowJson) => boolean, clock?: Pick<Clock, "start" | "step" | "count">) => (await Promise.all(Object.entries(flowsIn(definitionsOf(project).manifest)).filter(([, flow]) => which(flow)).map(([id]) => flowNow(project, id, moment, by, clock)))).filter((flow) => flow !== null);
