import type { Process, Step } from "../../sdk/v1.ts";
import type { OpenRun } from "../api/open-runs.ts";

/** What is known of one step of one thing: its tries, taken together. */
export type StepSeen = { first: number; last: number; done: boolean; skipped: boolean; failed: boolean; run: string; code: string };
/** Where it is now. `run` is empty when the step was expected and never came. */
export type Place = { kind: string; since: number; late: boolean; failed: boolean; run: string; state: OpenRun["state"] | "failed" | "missing"; code: string };
export type Passed = { kind: string; from: number; to: number };
export type Road = { began: number; /** 0 while it is under way. */ ended: number; at: Place[]; passed: Passed[] };

const UNITS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
/** "15m" in ms, and no limit when none is written. */
export function limitOf({ expectWithin }: Pick<Step, "expectWithin">) {
  const match = expectWithin?.match(/^(\d+)(s|m|h|d)$/);
  return match ? Number(match[1]) * UNITS[match[2] as "s"] : 0;
}
export const stagesOf = (process: Pick<Process, "steps">): Step[][] => process.steps.map((step) => step.parallel ?? [step]);

/**
 * One thing on its way through the steps. It is at every step that has a run in hand, and at the next one when the step before it
 * ended and nothing came. An optional step counts once a run of it was asked for, and never before.
 */
export function walk({ stages, seen: known, open, now, joins }: { stages: Step[][]; seen: ReadonlyMap<string, StepSeen>; open: ReadonlyMap<string, OpenRun>; now: number; /** false when two ids of one thing cannot be told to be the same: then nothing is said to be missing. */ joins: boolean }): Road {
  // A company is sent again every time it changes: what a step did before the process started over is another round.
  const again = Math.max(0, ...stages[0]!.flatMap(({ kind }) => known.get(kind)?.first ?? open.get(kind)?.since ?? []));
  const seen = new Map([...known].filter(([, { last }]) => last >= again));
  const at: Place[] = [];
  const passed: Passed[] = [];
  const firsts = [...[...seen.values()].map(({ first }) => first), ...[...open.values()].map(({ since }) => since)];
  const began = Math.min(...firsts);
  let left = began;
  let reached = -1;
  let ends = false;
  stages.forEach((stage, i) => {
    let latest = left;
    for (const step of stage) {
      const [did, run] = [seen.get(step.kind), open.get(step.kind)];
      if (did || run) reached = i;
      const limit = limitOf(step);
      if (run && !(did?.done && did.last > run.since)) {
        const since = Math.min(run.since, run.started || Infinity);
        at.push({ kind: step.kind, since, late: run.state !== "scheduled" && limit > 0 && now - since > limit, failed: false, run: run.id, state: run.state, code: run.code });
      } else if (did && !run && did.failed) at.push({ kind: step.kind, since: did.last, late: false, failed: true, run: did.run, state: "failed", code: did.code });
      else if (did?.done || did?.skipped) {
        passed.push({ kind: step.kind, from: Math.min(did.first, Math.max(left, began)), to: did.last });
        latest = Math.max(latest, did.last);
        // It said there is nothing to do: the steps after it never come, and that is right.
        if (did.skipped && !did.done) ends = true;
      }
    }
    left = latest;
  });
  if (!at.length && !ends && joins) {
    const next = stages[reached + 1]?.find(({ optional }) => !optional);
    const limit = next ? limitOf(next) : 0;
    if (next) at.push({ kind: next.kind, since: left, late: limit > 0 && now - left > limit, failed: false, run: "", state: "missing", code: "" });
  }
  return { began, ended: at.length ? 0 : left, at, passed };
}

export type Slots = { start: number; step: number; count: number };
/** How many there were at each moment, from when each came and left. */
export class Levels {
  #change: Float64Array;
  constructor(private slots: Slots) { this.#change = new Float64Array(slots.count + 1); }
  add({ from, to }: { from: number; to: number }) {
    const { start, step, count } = this.slots;
    const [a, b] = [Math.max(0, Math.ceil((from - start) / step)), Math.min(count, Math.ceil((to - start) / step))];
    if (b > a) { this.#change[a]!++; this.#change[b]!--; }
  }
  /** So many more from this slot on. */
  change(slot: number, by: number) { this.#change[slot]! += by; }
  get values() {
    let now = 0;
    return Array.from(this.#change.subarray(0, this.slots.count), (by) => (now += by));
  }
}
/** How many came in each step. */
export class Counted {
  values: number[];
  /** In them, before and after. */
  all = 0;
  constructor(private slots: Slots) { this.values = new Array<number>(slots.count).fill(0); }
  add(at: number) {
    this.all++;
    const slot = Math.floor((at - this.slots.start) / this.slots.step);
    if (slot >= 0 && slot < this.slots.count) this.values[slot]!++;
  }
}
