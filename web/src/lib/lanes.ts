import type { TimeLanes } from "@server/answers/time-lanes.ts";

/** Nothing it asked failed, and it did: its own code gave way, at the end of it. */
export function blamed(told: TimeLanes): TimeLanes {
  if (told.lanes.some(({ bad }) => bad)) return told;
  return { ...told, lanes: told.lanes.map((lane) => (lane.kind === "code" ? { ...lane, bad: true, bars: lane.bars.map((bar, i) => ({ ...bar, bad: i === lane.bars.length - 1 })) } : lane)) };
}
