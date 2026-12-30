import type { RunFile } from "@server/api/run-file.ts";
import * as say from "@web/lib/say.ts";
import { spoken } from "@web/lib/spoken.ts";
import type { Figure } from "../kit/index.ts";
import { lastTry, othersOf } from "./stands.ts";
import { isOver } from "./words.ts";

const long = (ms: number) => say.read(say.since(0, Math.max(0, ms)));
const took = (ms: number | null) => say.read(say.took(ms));
const tookOf = ({ start, ended, timed }: RunFile["tries"][number]) => (timed ? ended - start : null);
/** Four figures, those that say something in the state it is in. */
export function figuresOf(run: RunFile, within: number): Figure[] {
  const { tries, recorded, usual, now } = run;
  const [first, last] = [tries[0], lastTry(run)];
  const usually = (ms: number) => (ms ? `usually ${say.length(ms)}` : undefined);
  const lasts = within ? `${say.length(within)} at most` : usually(usual.took);
  const since = recorded ? Math.max(recorded.at, recorded.later) : run.began || now;
  /** Its last word, when it went wrong: the first thing that is read. */
  const why: Figure | false = last?.failed === true && { id: "why", label: run.failure ? `Refused by ${run.failure.name}` : "Error", value: spoken(last.code) || "Failed", note: `Try ${last.n}`, tone: "bad" };
  /** It was refused, and that is no failure: the same place, in the colour of any figure. */
  const denied: Figure | false = run.state === "REFUSED" && { id: "why", label: "Refused", value: spoken(last!.code) || "No reason", note: `Try ${last!.n}` };
  const tried: Figure = last ? { id: "tries", label: "Try", value: say.count(last.n) } : { id: "tries", label: "Tries", value: "0" };
  const before: Figure | false = Boolean(recorded && first) && { id: "before", label: "Waited before", ...took(Math.max(0, first!.start - since)), note: usually(usual.waited) };
  // Where they are listed, their block says how many.
  const others: Figure | false = run.waiting > 0 && !["behind", "also"].includes(othersOf(run)) && { id: "others", label: "Also waiting", value: say.count(run.waiting), unit: run.noun || undefined };
  const { putOff } = run;
  const list: (Figure | false)[] =
    putOff && run.state === "WAITING" && last?.ended
      ? [{ id: "later", label: "Put off", ...say.read(say.times(putOff.times, "time")), note: putOff.why || undefined }, { id: "waiting", label: "Waiting", ...long(now - since) }, last.retryAt > now ? { id: "next", label: "Next", ...long(last.retryAt - now), note: say.at(last.retryAt, "full") } : putOff.pace > 0 && { id: "pace", label: "Looks every", ...took(putOff.pace) }, others]
      :
    run.held && !run.held.taken
      ? [{ id: "slot", label: "Nobody took it", ...long(now - run.held.since), note: usually(usual.waited), tone: "bad" }, tried, before]
      : !last || (!isOver(run) && last.ended)
      ? [why || tried, { id: "waiting", label: "Waiting", ...long(now - since), note: since && last ? `since ${say.at(since)}` : usually(usual.waited) }, Boolean(last && last.retryAt > now) && { id: "next", label: "Next try", value: say.at(last!.retryAt, "full"), note: say.ahead(last!.retryAt, now) }, last !== undefined && { id: "took", label: "Took", ...took(tookOf(last)), note: usually(usual.took) }, others]
      : !last.ended
        ? [{ id: "slot", label: run.held?.passed ? "Since it was taken" : run.held ? `Blocked by ${run.held.by}` : "In its slot", ...long(now - last.start), note: lasts, ...(run.held && { tone: "bad" as const }) }, tried, before, others]
        : run.state === "FAILED"
          ? [why || tried, tries.length > 1 && { id: "over", label: "Over", ...long(last.ended - first!.start), note: `from ${say.at(first!.start)}` }, run.failure ? { id: "answer", label: "Last answer", value: run.failure.status ? String(run.failure.status) : "None", note: `after ${say.length(run.failure.took)}` } : { id: "took", label: "Took", ...took(tookOf(last)), note: usually(usual.took) }, run.same > 0 && { id: "same", label: "Same error", ...say.read(say.times(run.same, "run")) }, before, run.pace > 0 && { id: "pace", label: "Runs every", ...took(run.pace) }]
          : [denied, { id: "took", label: "Took", ...took(tookOf(last)), note: lasts }, !denied && last.n > 1 && tried, before, run.pace > 0 && { id: "pace", label: "Runs every", ...took(run.pace) }, { id: "ended", label: "Ended", value: say.clock(last.ended, "second"), note: say.day(last.ended) === say.day(now) ? undefined : say.day(last.ended) }];
  return list.filter((one) => one !== false).slice(0, 4);
}
