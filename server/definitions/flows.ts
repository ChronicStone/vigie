import { type AppStepJson, type FlowJson, type ManifestJson } from "../../sdk/json/index.ts";
import { type Actor } from "../api/http.ts";
import { asked } from "./asked.ts";
import { type Moment } from "./one.ts";
import { boundsOf } from "./show.ts";
import { definitionsOf } from "./store.ts";
import { type Journey, type Understood } from "./understood.ts";

export type FlowStep = { name: string; /** How many got to it. */ reached: number; running: number; stuck: number; failed: number };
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
  /** Half of those that ended took less, in milliseconds. Null when none ended. */
  usual: number | null;
  steps: FlowStep[];
};

export const spoken = (name: string) => name.charAt(0).toUpperCase() + name.slice(1).replace(/[-_.]/g, " ");

/** What an entity, or the first step that says it, has its id under. A page shows the same thing by it. */
const heldIn = ({ ids, steps }: Journey) => { const [id] = ids ?? []; const said = steps.flatMap(({ id }) => id ?? []).find((part) => typeof part !== "string"); return (typeof id === "string" ? id : id?.in) ?? (typeof said === "object" ? said.ref : "id"); };
/** A flow as the pages know it, and the question it is asked by. Those of visits are not here: nothing of them waits. */
export type FlowSeen = FlowJson & { /** Its name in a question. */ from: string; /** The attribute that carries its id. */ field: string; /** What it says of the step: the one it waits for, or the last one it came to. */ says: "waits for" | "came to"; took: "took" | "duration" };
export function flowsIn({ flows, signals, journeys = {} }: Pick<ManifestJson, "flows" | "signals"> & Partial<Pick<Understood, "journeys">>): Record<string, FlowSeen> {
  const before = Object.entries(flows).map(([id, flow]): [string, FlowSeen] => { const field = signals[flow.start.from]?.fields[flow.by]; return [id, { ...flow, from: id, field: (field && "attribute" in field && field.attribute) || flow.by, says: "waits for", took: "took" }]; });
  const now = Object.entries(journeys).filter(([key, { follow }]) => typeof follow !== "string" && !Object.hasOwn(flows, key.slice("flow:".length))).map(([key, journey]): [string, FlowSeen] => {
    const on = ({ on: { key, only }, where }: AppStepJson) => { const narrowed = [only, where].filter((each) => each !== undefined); return { from: key, ...(narrowed.length && { where: narrowed }) }; };
    const [first, ...rest] = journey.steps;
    return [key.slice("flow:".length), { by: "id", start: on(first!), title: journey.label, from: key, field: heldIn(journey), says: "came to", took: "duration", steps: rest.map((step) => ({ name: step.name, title: step.label, on: on(step), ...(step.within && { within: step.within }), ...(step.optional && { optional: true }), ...(step.beside && { beside: true }) })) }];
  });
  return Object.fromEntries([...before, ...now]);
}
/** The step it waits for, by name: after the last one it came to, the next that has to happen. */
export function waitsFor({ says, steps }: FlowSeen, step: string): string {
  if (says === "waits for") return step;
  const after = steps.slice(steps.findIndex(({ name }) => name === step) + 1);
  return (after.find(({ optional }) => !optional) ?? after[0] ?? steps.at(-1)!).name;
}

/** Where the things a flow follows are, step by step, for those that began in the period. With `since`, for those that were under way in it. */
export async function flowNow(project: string, id: string, moment: Moment, by: Actor): Promise<FlowNow | null> {
  const { manifest } = definitionsOf(project);
  const flows = flowsIn(manifest);
  if (!Object.hasOwn(flows, id)) return null;
  const flow = flows[id]!;
  const bounds = boundsOf(project, moment, by);
  const [places, took] = await Promise.all([
    asked("groups", { from: flow.from, measure: "count", by: ["state", "step"], top: 200 }, bounds),
    asked("one", { from: flow.from, where: [{ state: "done" }], measure: { p50: flow.took } }, bounds),
  ]);
  const groups = places?.groups ?? [];
  const count = (state?: string, step?: string) => groups.reduce((sum, { by: at, value }) => sum + ((!state || at.state === state) && (!step || (at.state !== "done" && waitsFor(flow, String(at.step)) === step)) ? (value ?? 0) : 0), 0);
  const started = count();
  // One that waits for a step has been through all those before it.
  let left = started;
  const steps = flow.steps.map(({ name, title }): FlowStep => {
    const [running, stuck, failed] = [count("running", name), count("stuck", name), count("failed", name)];
    left -= running + stuck + failed;
    return { name: title ?? spoken(name), reached: Math.max(0, left), running, stuck, failed };
  });
  // What begins it is a step as well: it says how many there are to follow.
  const begins = flow.says === "came to" ? manifest.journeys[flow.from]!.steps[0]! : undefined;
  const first = begins ? (begins.label ?? spoken(begins.name)) : Object.hasOwn(manifest.signals, flow.start.from) ? manifest.signals[flow.start.from]!.title : undefined;
  steps.unshift({ name: first ?? spoken(flow.start.from), reached: started, running: 0, stuck: 0, failed: 0 });
  return { id, title: flow.title ?? spoken(id), by: flow.by, started, done: count("done"), running: count("running"), stuck: count("stuck"), failed: count("failed"), usual: took?.value ?? null, steps };
}

export const flowsNow = async (project: string, moment: Moment, by: Actor, which: (flow: FlowJson) => boolean) => (await Promise.all(Object.entries(flowsIn(definitionsOf(project).manifest)).filter(([, flow]) => which(flow)).map(([id]) => flowNow(project, id, moment, by)))).filter((flow) => flow !== null);
