import type { CallStep, StepKind } from "@server/api/parts.ts";
import type { RouteCall } from "@server/api/time-lanes.ts";
import { at, count, length, times } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { asStep, type Kind, Read, TimeLanes, Timeline, type TimelineStep } from "../kit/index.ts";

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

/** What one request waited for. `call`: null when none of them left a trace. */
export function CallLanes({ label, call }: { label: string; call: RouteCall | null }) {
  return <TimeLanes label={label} of={call?.lanes ?? null} format={length} many={(n, kind) => times(n, kind === "database" ? "query" : kind === "queue" ? "job" : "call")} open={(step) => ({ to: toOf({ is: "trace", id: call!.trace }).to, search: { span: step } })}
    about={call && <><small>{call.hasFailed ? "Failed" : "Slowest"}</small>{at(call.at, "full")}<Read as="status">{String(call.status)}</Read></>} />;
}
