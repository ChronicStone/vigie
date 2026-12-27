import type { homeMachinesFn } from "@web/fns/home.ts";
import type { ChartEvent } from "../kit/index.ts";

/** A machine that fell silent is on every chart, at the moment it did. */
export function eventsOf({ start, step, cpu }: Awaited<ReturnType<typeof homeMachinesFn>>): ChartEvent[] {
  return cpu.filter(({ silent }) => silent).map(({ name, values }) => ({ at: start + (values.findLastIndex((value) => value !== null) + 1) * step, label: `${name} stops`, tone: "bad" as const }));
}
