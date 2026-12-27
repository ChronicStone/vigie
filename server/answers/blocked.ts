/** Why a queue does not move. Said only when the data shows who is in the way, so a queue that is only busy is never called blocked. */
export type Blocker = {
  kind: "worker" | "provider";
  name: string;
  /** The address of the provider. */
  host?: string;
  /** "silent", "429, too fast" */
  why: string;
  since: number;
  /** The run that has the slot. None when the worker left with nothing in its hands. */
  run?: string;
};

/** A worker says something every few seconds, even with nothing to do. After this long without a word it is not only slow. */
export const SILENT = 2 * 60_000;
export const heldBy = (life: { last: number } | undefined, now: number) => Boolean(life && now - life.last > SILENT);

type Open = { id: string; state: string; /** Its queue went on without it: it is in nobody's way. */ passed?: true; tries: number; worker: string; started: number };

/** A worker has it, whether it still answers or not. */
export const hasSlot = ({ state, passed }: Pick<Open, "state" | "passed">) => state === "running" || (state === "held" && !passed);
/** A silent worker has it. */
export const isHeld = (run: Pick<Open, "state" | "passed">) => run.state === "held" && hasSlot(run);

/** A silent worker blocks a queue when it holds every slot, or when nothing has finished since it went silent. */
export function heldSlots({ runs, slots, lastFinished, life }: { runs: readonly Open[]; slots?: number; lastFinished: number; life: ReadonlyMap<string, { last: number }> }): Blocker | null {
  const held = runs.filter(isHeld);
  const [first] = held.toSorted((a, b) => a.started - b.started);
  if (!first || !runs.some(({ state }) => state === "waiting")) return null;
  const since = life.get(first.worker)?.last ?? first.started;
  if (!(slots && held.length >= slots) && lastFinished > since) return null;
  return { kind: "worker", name: first.worker, why: "silent", since, run: first.id };
}

type Waits = Open & { since: number; next: number };
export type LastRun = { run: string; worker: string; at: number };
/** Runs are due for too long, none is under way, and the queue has not finished one either: nobody takes them. */
function nobodyTakes({ runs, last, now, lateAfter }: { runs: readonly Waits[]; last?: LastRun; now: number; lateAfter: number }) {
  if (runs.some(hasSlot) || (last && now - last.at < lateAfter)) return false;
  // One that is tried again later is not due.
  return runs.some(({ state, since, next }) => state === "waiting" && now - Math.max(since, next) >= lateAfter);
}
/** The last worker that took one went away with nothing in its hands, and no other came. */
export function abandoned(of: { runs: readonly Waits[]; last?: LastRun; life: ReadonlyMap<string, { last: number }>; now: number; lateAfter: number }): Blocker | null {
  if (!of.last?.worker || !nobodyTakes(of)) return null;
  const since = Math.max(of.life.get(of.last.worker)?.last ?? 0, of.last.at);
  return of.now - since > SILENT ? { kind: "worker", name: of.last.worker, why: "silent", since } : null;
}
export type Stopped = LastRun & { since: number };
/** Nobody takes them, and nobody is known to be in the way: what is known is the last run, and who did it. */
export function stopped(of: { runs: readonly Waits[]; last?: LastRun; now: number; lateAfter: number }): Stopped | null {
  if (!nobodyTakes(of)) return null;
  return of.last ? { ...of.last, since: of.last.at } : { run: "", worker: "", at: 0, since: Math.min(...of.runs.filter(({ state }) => state === "waiting").map(({ since }) => since)) };
}

const FEWEST = 5;
export type Refusal = { host: string; name: string; status: number; runs: number };
/** A provider blocks a queue when at least half of what waits was refused by it, with the same answer. */
export function refusing({ runs, refusals, minutes }: { runs: readonly Open[]; refusals: readonly Refusal[]; minutes: readonly { at: number; refused: number }[] }): Blocker | null {
  const waiting = runs.filter(({ state }) => state === "waiting" || state === "scheduled").length;
  const [worst] = refusals.toSorted((a, b) => b.runs - a.runs);
  if (!worst || worst.runs < FEWEST || worst.runs * 2 < waiting) return null;
  const since = streak(minutes);
  return since ? { kind: "provider", name: worst.name, host: worst.host, why: refusalOf(worst.status), since } : null;
}

/** down: when half of what is asked fails. */
export function refusalOf(status: number, down = true) {
  if (status === 0) return "silent";
  if (status === 429) return "429, too fast";
  if (status === 401 || status === 403) return `${status}, not allowed`;
  return status >= 500 && down ? `${status}, down` : `${status}`;
}

const MINUTE = 60_000;
const GAP = 3 * MINUTE;
/** When the refusals of now began: back from the newest one, for as long as three minutes never go by without one. */
export function streak(minutes: readonly { at: number; refused: number }[]) {
  const refused = minutes.filter((minute) => minute.refused).toSorted((a, b) => b.at - a.at);
  let since = refused[0]?.at ?? 0;
  for (const { at } of refused) {
    if (since - at > GAP) break;
    since = at;
  }
  return since;
}
