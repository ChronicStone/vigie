import type { RunFile } from "@server/api/run-file.ts";
import type { Queue } from "@server/api/queues.ts";
import * as say from "@web/lib/say.ts";

/** One run of a list. A job whose runs all have the same id is told apart by the trace of each. */
export const keyOf = ({ id, trace }: { id: string; trace?: string }) => (trace ? `${id}@${trace}` : id);
export function runOf(key: string): { is: "run"; id: string; trace?: string } {
  const [, id, trace] = /^(.+)@([0-9a-f]{32})$/.exec(key) ?? [];
  return id ? { is: "run", id, trace } : { is: "run", id: key };
}

const OVER = new Set(["FAILED", "DONE", "SKIPPED", "CANCELLED"]);
/** It will not be tried again by itself. */
export const isOver = ({ state }: Pick<RunFile, "state">) => OVER.has(state);

/** Nothing in it moves, whoever is in the way. */
export const isStuck = ({ blocker, stopped }: Queue) => blocker !== null || stopped !== null;
/** What is wrong with a queue, in two or three words: "Blocked 41 min", "No worker 41 min", "Stopped 41 min", "Refused 28 min", "Late 12 min". Its switch is off: "Off 3 h", and nothing is wrong. */
export function stateOf({ blocker, stopped, held, late, oldest }: Queue, now: number, whole = false) {
  if (blocker) {
    const long = say.since(blocker.since, now);
    if (blocker.kind === "worker" && !blocker.run) return `No worker ${whole ? "for " : ""}${long}`;
    const said = blocker.kind === "worker" ? "Blocked" : "Refused";
    return whole ? `${said} by ${blocker.name}, ${long}` : `${said} ${long}`;
  }
  if (stopped) return `Stopped ${say.since(stopped.since, now)}`;
  if (held) return held.by.since ? `Off ${say.since(held.by.since, now)}` : "Off";
  return late ? `Late ${say.since(0, oldest)}` : "";
}

export const since = say.since;
/** A duration cut in two, for a figure: 41 and min. */
export const parted = (ms: number) => say.read(ms < 60_000 ? say.length(ms) : say.since(0, ms));

export const isToday = (at: number) => new Date(at).toDateString() === new Date().toDateString();
/** When a run ended: its second today, its day and its hour before. */
export const endedAt = (at: number) => (isToday(at) ? say.clock(at, "second") : say.at(at, "full"));
