import { type Process, type Step } from "../../sdk/v1.ts";
import { type EntityJson, type FlowJson, type ManifestJson, type SelectionJson, type StepJson } from "../../sdk/json/index.ts";
import { DEFAULT_PROJECT } from "../access/store.ts";
import { stagesOf } from "../answers/road.ts";
import { projectHere } from "../api/place.ts";
import { registry } from "../extensions/index.ts";
import { flowsIn, spoken } from "./flows.ts";
import { placesOf } from "./one.ts";
import { definitionsOf, type Kept } from "./store.ts";

/** Where it is written: a file of the server's folder, or the file and the line of the app. */
export type Followed = Process & { file: string };

const read = new WeakMap<ManifestJson, Followed[]>();

/** What is followed run by run, so a page says who holds each step: the processes of the server's folder, then the flows of this project that are made of jobs. */
export function followed(): Followed[] {
  const kept = definitionsOf(projectHere() ?? DEFAULT_PROJECT);
  const known = read.get(kept.manifest) ?? Object.entries(kept.manifest.flows).flatMap(([id, flow]) => (flow.jobs ? [asProcess(id, flow, kept)] : []));
  read.set(kept.manifest, known);
  // One that was written again as a flow, under the same id, takes the place of the first.
  const again = new Set(known.map(({ id }) => id));
  return [...registry.processes.filter(({ id }) => !again.has(id)), ...known];
}

export function asProcess(id: string, { start, steps, title = spoken(id), jobs }: FlowJson, { manifest, places }: Kept): Followed {
  const { entity, first } = jobs!;
  const stages: Step[][] = [];
  for (const { name, title: called = spoken(name), on, within, optional, beside } of [{ ...first, on: start } as StepJson, ...steps]) {
    const step: Step = { kind: jobIn(on, manifest) ?? name, label: called, expectWithin: typeof within === "string" ? within : undefined, optional };
    if (beside && stages.length) stages.at(-1)!.push(step);
    else stages.push([step]);
  }
  return {
    kind: "process", id, title, subject: entity, file: places[`flows/${id}`] ?? "",
    keyPrefix: beforeKey(manifest.entities[entity]),
    steps: stages.map((stage) => (stage.length > 1 ? { kind: "", label: "", parallel: stage } : stage[0]!)),
  };
}

/** What each job is called in what one of these goes through: "receipts.render" is Receipt. Empty when nothing says its steps. */
export function stepNames(entity: string): ReadonlyMap<string, string> {
  const { manifest } = definitionsOf(projectHere() ?? DEFAULT_PROJECT);
  const places = placesOf(manifest.entities[entity] ?? { ids: [] });
  const ofJobs = followed().filter(({ subject, keyPrefix }) => subject === entity || (keyPrefix && keyPrefix === beforeKey(manifest.entities[entity])));
  const ofCalls = Object.values(flowsIn(manifest)).filter(({ jobs, field }) => !jobs && places.some(({ attribute }) => attribute === field));
  return new Map([
    ...ofCalls.flatMap(({ steps }) => steps.flatMap(({ name, title = spoken(name), on }) => { const job = jobIn(on, manifest); return job ? [[job, title] as const] : []; })),
    ...ofJobs.flatMap((process) => stagesOf(process).flat().map(({ kind, label }) => [kind, label] as const)),
  ]);
}

/** What the key of a run starts with when it is about one of these: "order:". */
export const beforeKey = (thing: Pick<EntityJson, "ids"> | undefined) => (thing && placesOf(thing).find(({ attribute }) => attribute === "task.key")?.before) ?? "";

/** The job a signal comes from, through the signals it is made of. */
export function jobIn({ from, where = [] }: SelectionJson, manifest: Pick<ManifestJson, "signals">): string | undefined {
  const kind = where.map((each) => ("kind" in each ? each.kind : undefined)).find((each) => typeof each === "string");
  return kind ?? (Object.hasOwn(manifest.signals, from) ? jobIn(manifest.signals[from]!, manifest) : undefined);
}
