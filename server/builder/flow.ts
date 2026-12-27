import { type AnyEntity, keyOf } from "./entity.ts";
import { field, type Field, type Fields, type Named, type ValueOf } from "./field.ts";
import { type Duration, type StepJson } from "../../sdk/json/index.ts";
import { written } from "./made.ts";
import { node, type SelectionNode, type SourceNode } from "./node.ts";
import { type Job } from "./point.ts";
import { queryable, type Filter, type Queryable } from "./query.ts";
import { type Signal, tasks } from "./signal.ts";

export type State = "running" | "stuck" | "failed" | "done";

/** What Vigie works out for each thing a flow follows, next to the fields of its start. */
type Progress<By extends string, S extends string> = { readonly [K in By]: Field<"id", string> } & {
  readonly state: Field<"choice", State>;
  /** The step it is at. Null when done. */
  readonly step: Field<"choice", S | null>;
  /** Since the last step that happened. Null when done. */
  readonly waited: Field<"duration", number | null>;
  /** From the start to the last step. While it is not done, only "not less than so far" is known, and a filter says so. */
  readonly took: Field<"duration", number | null>;
  /** The reason the failed step gave. */
  readonly why: Field<"text", string | null>;
};
type FlowFields<F extends Fields, By extends string, S extends string> = Omit<F, By | keyof Progress<By, S>> & Progress<By, S>;

/** The things a flow follows, one row each. Count them, watch them, list them and act on them like any event. */
export interface Flow<F extends Fields = Fields> extends Queryable<F> {
  readonly follows: true;
  readonly running: Queryable<F>;
  /** Past a deadline, and nothing failed. Nobody finds these by looking at errors. */
  readonly stuck: Queryable<F>;
  readonly failed: Queryable<F>;
  readonly done: Queryable<F>;
}

type Deadline<F extends Fields> = Duration | { [K in Named<F, "text" | "choice">]: { by: K; default: Duration; is: { readonly [V in NonNullable<ValueOf<F[K]>> & string]?: Duration } } }[Named<F, "text" | "choice">];
type Step<F extends Fields> = {
  on: Signal<Fields>;
  /** What people call it. Its own name, unless you say. */
  title?: string;
  /** How long after the step before it. Past that, it is stuck. */
  within?: Deadline<F>;
  /** Only expected when the start matches: `{ plan: "vip" }`. */
  when?: Filter<F>;
};

type JobStep = {
  on: Job;
  title?: string;
  /** How long it may take to come, or to be done once it was asked for. Past that, it is late. */
  within?: Duration;
  /** The thing can be done without it. */
  optional?: boolean;
  /** At the same time as the step before it, not after it. */
  beside?: boolean;
};

/**
 * Things that should happen, in order, to whatever `by` names.
 * A step that does not carry that id is found through an id it shares with an earlier one.
 *
 * When every step is a job, name the thing it is about, and give the jobs. The first one begins it, and the page says which
 * worker or provider holds each step.
 */
export function flow<S extends string>(id: string, options: { by: AnyEntity; steps: { readonly [K in S]: JobStep }; title?: string }): Flow<FlowFields<(typeof tasks)["fields"], "key", S>>;
export function flow<F extends Fields, By extends Named<F, "id">, S extends string>(id: string, options: { by: By; start: Signal<F>; steps: { readonly [K in S]: Step<F> }; title?: string }): Flow<FlowFields<F, By, S>>;
export function flow(id: string, options: OfJobs | Followed): unknown {
  const { by, start, title, jobs, ...rest } = isOfJobs(options) ? signalsOf(options) : options;
  const steps = Object.entries(rest.steps).map(([name, { on, ...step }]) => ({ name, on: on[node], ...(step as Omit<StepJson, "name" | "on">) }));
  const [one, ...others] = steps.map(({ name }) => name) as [string, ...string[]];
  const fields = { ...start.fields, [by]: start.fields[by]!, state: field.choice("state", ["running", "stuck", "failed", "done"]), step: field.choice("step", [one, ...others]), waited: field.duration("waited"), took: field.duration("took"), why: field.text("why") } as Fields;
  const every: SelectionNode = { source: { is: "flow", id, by, start: start[node], steps, title, jobs }, where: [] };
  const narrow = (selection: SelectionNode): Queryable => queryable(selection, fields, narrow);
  written({ kind: "flows", id });
  const only = (state: State) => narrow({ ...every, where: [{ state }] });
  return { follows: true, ...narrow(every), running: only("running"), stuck: only("stuck"), failed: only("failed"), done: only("done") };
}

type OfJobs = { by: AnyEntity; steps: Readonly<Record<string, JobStep>>; title?: string };
type Happens = Pick<Signal, typeof node | "fields">;
type Followed = { by: string; start: Happens; steps: Readonly<Record<string, Omit<StepJson, "name" | "on" | "when" | "within"> & { on: Happens; within?: unknown; when?: unknown }>>; title?: string; jobs?: Extract<SourceNode, { is: "flow" }>["jobs"] };
const isOfJobs = (options: OfJobs | Followed): options is OfJobs => typeof options.by !== "string";

/** A run knows what it is about by its key: "order:o_7781". */
function signalsOf({ by, steps, title }: OfJobs): Followed {
  const [first, ...rest] = Object.entries(steps);
  if (!first || !rest.length) throw Object.assign(new Error("A flow of jobs needs two steps: the job that begins it, and one that follows."), { fix: "Add the job that comes next." });
  const [before = ""] = keyOf(by).as.split("*");
  const [name, { on, title: called, within }] = first;
  return {
    by: "key",
    title,
    start: tasks.of(on).where({ outcome: "succeeded" }, ...(before ? [{ key: { startsWith: before } }] : [])),
    steps: Object.fromEntries(rest.map(([next, { on: job, ...step }]) => [next, { ...step, on: tasks.of(job) }])),
    jobs: { entity: by, first: { name, title: called, within } },
  };
}
