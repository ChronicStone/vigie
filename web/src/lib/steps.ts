import type { Step } from "@server/answers/trace-steps.ts";
import type { Kind, TimelineStep } from "../kit/index.ts";
import { length } from "./say.ts";

/** What each kind of step is called, wherever its time is counted. */
export const FAMILY = { code: "Code", database: "Database", provider: "Providers", model: "Models", cache: "Cache", queue: "Waiting" } as const satisfies Record<Step["kind"], string>;
/** The shade it has in every drawing: a model is a provider like another. */
export const shadeOf = (kind: Step["kind"]) => (kind === "model" ? "provider" : kind);

const ICON: Record<Step["kind"], Kind> = { code: "service", database: "database", provider: "provider", model: "message", cache: "cache", queue: "queue" };
export const iconOf = (step: Pick<Step, "kind" | "id" | "attrs" | "run">): Kind => (step.kind === "queue" && !step.run ? "clock" : step.attrs["task.kind"] && !step.run ? "worker" : ICON[step.kind]);
/** How long a step took. Of many calls it is theirs together: the pauses between them are not its time, as in what is usual. */
export const tookOf = (step: Pick<Step, "duration" | "own" | "calls">) => (step.calls.length ? step.own : step.duration);

/** A trace in a few bars: its longest steps and whatever broke, in the order they ran, without what only holds others. */
export function fewSteps(steps: readonly Step[], whole: number, most = 8) {
  const holds = new Set(steps.map(({ parent }) => parent));
  const leaves = steps.filter((step) => !step.missing && !step.run && !holds.has(step.id));
  const kept = new Set(leaves.toSorted((a, b) => Number(b.bad) - Number(a.bad) || b.duration - a.duration).slice(0, most));
  return leaves.filter((step) => kept.has(step) && (step.bad || step.duration > whole * 0.004));
}
/** Steps as the lanes of a <Timeline>, from `start`. */
export const lanesOf = (steps: readonly Step[], start = 0): TimelineStep[] =>
  steps.map((step) => ({ id: step.id, name: step.name, start: step.start - start, took: step.duration, as: shadeOf(step.kind), bad: step.bad, kind: iconOf(step), marks: step.calls.length ? step.calls.map(([from, took]) => [from - start, took] as const) : undefined, figure: length(tookOf(step)) }));
