import type { ProcessNow, StepNow } from "@server/api/process-board.ts";
import type { VisitFile, VisitFlow } from "@server/api/visits.ts";
import * as say from "@web/lib/say.ts";
import { came, codeOf, daysOf, endsOf, kindOfKey, stepsOf } from "@web/lib/reached.ts";
import type { Figure, Kind, ReachedStep } from "../kit/index.ts";

/** A flow as it is drawn, whatever goes through it: orders that must all arrive, or visits of which many leave. */
export type Seen = {
  id: string; title: string;
  tag: { says: string; bad: boolean } | null;
  /** Somebody or something is lost now. */
  isBad: boolean;
  /** Something went through it in this period. */
  isLive: boolean;
  /** Its figures in one line, for one where nothing is wrong. */
  said: string[];
  figures: Figure[];
  steps: ReachedStep[];
  /** The first and the last day that its steps are drawn over. */
  ends?: readonly [string, string];
  began: number; done: number;
};

export const kindOf = ({ provider, on = "" }: { provider: boolean; on?: string }): Kind => (provider ? "provider" : on.includes(":") ? kindOfKey(on) : "queue");

export const isStuck = ({ blocker, waiting }: StepNow) => blocker !== null && waiting > 0;
/** The cause, in as few words as there are: who does not answer and how, or when the last one gave up. */
const whyOf = ({ blocker, waiting, failedAt }: StepNow) => (blocker && waiting ? `${blocker.name}: ${blocker.why}` : failedAt ? `last failure ${say.at(failedAt)}` : undefined);

export function ofThings(process: ProcessNow): Seen {
  const { id, title, steps, failed, late, underWay, stuck, finished, usual, since, trend, began, noun, one, clock } = process;
  const still = steps.filter(isStuck);
  const isBad = still.length > 0;
  const howMany = (n: number) => (one ? say.read(say.times(n, one, noun)) : { value: say.count(n) });
  const figures: Figure[] = [
    // When none of them moves, they are said once.
    ...(stuck && stuck === underWay ? [] : [{ id: "underWay", label: "Under way", ...howMany(underWay), trend: trend?.underWay }]),
    { id: "stuck", label: "Stuck", ...(stuck && stuck === underWay ? howMany(stuck) : { value: say.count(stuck) }), note: since ? `since ${say.at(since, "full")}` : undefined, tone: stuck ? "bad" : undefined, trend: trend?.stuck },
    { id: "late", label: "Late", value: say.count(late), tone: late && since ? "bad" : undefined, trend: trend?.late },
    { id: "finished", label: "Finished", value: say.count(finished), note: usual ? `${say.length(usual)} each` : undefined, trend: trend?.finished },
  ];
  return {
    id, title, isBad, isLive: underWay > 0 || began > 0, figures, began, done: finished,
    tag: isBad ? { bad: true, says: `Stuck at ${still[1] ? say.times(still.length, "step") : still[0]!.label}` } : failed ? { bad: false, says: `${say.count(failed)} failed` } : late ? { bad: false, says: `${say.count(late)} late` } : null,
    said: [`${say.count(underWay)} under way`, `${say.count(finished)} finished`],
    ends: steps[0]?.passed ? endsOf({ passed: steps[0].passed }, clock) : undefined,
    steps: steps.map((step): ReachedStep => {
      const { kind, label, through, waiting, failed: gone, on = kind, passed, usual, blocker } = step;
      const there = waiting + gone;
      return {
        id: kind, label, kind: kindOf(step), code: codeOf(on, label), reached: through, unit: there ? `of ${say.count(through + there)}` : "finished",
        half: usual ? say.read(say.length(usual)) : undefined, passed: passed ? daysOf(passed, clock) : undefined,
        held: there ? { waiting, failed: gone, why: whyOf(step), since: blocker && waiting ? say.since(blocker.since, clock.start + clock.step * (passed?.length ?? 0)) : undefined, bad: isStuck(step) || gone > 0 } : undefined,
      };
    }),
  };
}

/** A week worked out for one day is no exact number. */
const about = (n: number) => `usually ${say.count(n < 100 ? Math.round(n) : Number(n.toPrecision(3)))}`;
const through = (began: number, done: number) => (began ? say.share(done / began) : "None");

export function ofVisits(flow: VisitFlow): Seen {
  const { id, title, began, done, follow, drop, clock } = flow;
  return {
    id, title, began, done, isBad: drop !== null, isLive: began > 0,
    tag: drop ? { bad: true, says: `Drop at ${drop}` } : null,
    said: [came(began, follow), ...(began ? [`${through(began, done)} through`] : [])],
    figures: [
      { id: "through", label: "Through", value: through(began, done), tone: drop ? "bad" : undefined },
      { id: "began", label: follow === "user" ? "People" : "Visits", value: say.count(began) },
      { id: "done", label: flow.steps.at(-1)!.label, value: say.count(done) },
    ],
    ends: endsOf(flow.steps[0]!, clock),
    steps: stepsOf(flow.steps.map((step, i) => ({ ...step, share: i && flow.steps[i - 1]!.reached ? step.reached / flow.steps[i - 1]!.reached : null, drop: step.label === drop })), clock, follow),
  };
}

/** The same with all that its own page knows: what is usual, and its curves. */
export function ofVisitFile(file: VisitFile): Seen {
  const { series, usual, began, done, took, steps, follow, clock } = file;
  const drop = steps.find((step) => step.drop)?.label ?? null;
  const tone = drop ? "bad" as const : undefined;
  return {
    ...ofVisits({ ...file, drop }),
    figures: [
      { id: "through", label: "Through", value: through(began, done), note: usual?.through ? `usually ${say.share(usual.through)}` : undefined, tone, trend: series.through },
      { id: "began", label: follow === "user" ? "People" : "Visits", value: say.count(began), note: usual ? about(usual.began) : undefined, trend: series.began },
      { id: "done", label: steps.at(-1)!.label, value: say.count(done), note: usual ? about(usual.done) : undefined, trend: series.done },
      { id: "took", label: "Half take less", ...(took === null ? { value: "None" } : say.read(say.length(took))), trend: series.took },
    ],
    steps: stepsOf(steps, clock, follow),
  };
}
