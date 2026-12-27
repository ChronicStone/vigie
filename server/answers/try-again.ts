import { shortRelease } from "../lib/short-release.ts";
/** Whether a run that gave up would work now. Read from what the same queue did since, and never promised. */
export type Verdict = { says: string; still?: true };

const RECENT = 10 * 60_000;
const ENOUGH = 20;
const HOUR = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });

/**
 * "Still failing", "Works since 13:20", "Not since 287f5d61", "Only these runs". Nothing when too few runs came after to tell.
 * An outage fails most of what runs. When others went well at the same moment, the reason is in the run itself.
 */
export function verdictOf({ now, failed, last, version, since, finishedDuring, clock = (at) => HOUR.format(at) }: { now: number; failed: number; last: number; version: string; since: { finished: number; first: number; version: string }; finishedDuring: number; clock?: (at: number) => string }): Verdict {
  // Nothing ran after it: a queue that failed three times and never went well is broken, one failure says nothing.
  if (!since.finished) return failed >= 3 ? { says: "Still failing", still: true } : { says: "" };
  const outage = failed >= 3 && failed > finishedDuring;
  if (outage) return now - last < RECENT && since.finished < ENOUGH ? { says: "Still failing", still: true } : { says: `Works since ${clock(since.first)}` };
  if (since.finished >= ENOUGH && version && since.version && version !== since.version && now - last > RECENT) return { says: `Not since ${shortRelease(since.version)}` };
  if (since.finished + finishedDuring < ENOUGH) return { says: "" };
  return { says: "Only these runs" };
}
