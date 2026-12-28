import type { CallStep, StepKind } from "@server/api/parts.ts";
import { count, length, times } from "@web/lib/say.ts";
import { asStep, type Kind, Read, Timeline, type TimelineStep } from "../kit/index.ts";

const ICON: Record<StepKind, Kind> = { service: "service", database: "database", provider: "provider", cache: "cache", queue: "queue" };
const laneOf = ({ id, kind, name, start, duration, times: n, marks, failed, place }: CallStep, isHot: boolean): TimelineStep => ({
  id, name: place ? <span title={`${place.path}:${place.line}`}><Read as={asStep(ICON[kind])}>{name}</Read></span> : name, kind: ICON[kind], as: kind === "service" ? "code" : kind, start, took: duration, marks, bad: failed || isHot, note: n > 1 ? `${count(n)}×` : undefined, figure: length(duration),
});

/** One call, step by step. `hot`: the step to look at. Left out, it is on its way. */
export function CallSteps({ call, hot }: { call: { steps: readonly CallStep[]; lasted: number; more: number } | undefined; hot?: (step: CallStep) => boolean }) {
  if (!call) return <Timeline waiting label="One request" />;
  const { steps, lasted, more } = call;
  return <Timeline label="One request" steps={steps.map((step) => laneOf(step, Boolean(hot?.(step))))} whole={lasted} format={length} more={more > 0 ? times(more, "shorter step") : undefined} />;
}

/** The whole call, then what took longest of it in the order it ran: what a block of a page has room for. */
const ROOM = 7;
/** One call on one scale, under the name of the service that answered. The longest step is white, the one to look at is in the red. */
export function CallBrief({ call, hot }: { call: { service: string; steps: readonly CallStep[]; lasted: number; more: number } | undefined; hot?: (step: CallStep) => boolean }) {
  if (!call) return <Timeline waiting brief label="One call" />;
  const { service, steps, lasted, more } = call;
  const kept = new Set(steps.length <= ROOM ? steps : steps.toSorted((a, b) => Number(b.failed) - Number(a.failed) || b.duration - a.duration).slice(0, ROOM - 1));
  const left = more + steps.length - kept.size;
  const longest = steps.toSorted((a, b) => b.duration - a.duration)[0];
  const lanes = steps.filter((step) => kept.has(step)).map((step): TimelineStep => ({ ...laneOf(step, Boolean(hot?.(step))), stands: step === longest ? "longest" : undefined }));
  return <Timeline brief label="One call" steps={[{ id: "whole", name: service, kind: "service", start: 0, took: lasted, stands: "whole", figure: length(lasted) }, ...lanes]} whole={lasted} format={length} hours={{ from: "0", to: length(lasted) }} more={left > 0 ? times(left, "shorter step") : undefined} />;
}
