import type { ProcessNow, StepFile, StepNow, Waiting } from "@server/api/process-board.ts";
import type { VisitFile, VisitFlow } from "@server/api/visits.ts";
import type { ShownFact } from "@server/definitions/shown.ts";
import * as say from "@web/lib/say.ts";
import { came, codeOf, daysOf, endsOf, kindOfKey, stepsOf } from "@web/lib/reached.ts";
import { spoken } from "@web/lib/spoken.ts";
import { type Kind, placesOf, type ReachedPlace, type ReachedStep } from "../kit/index.ts";

/** A flow as it is drawn, whatever goes through it: orders that must all arrive, or visits of which many leave. */
export type Seen = {
  id: string; title: string;
  /** Somebody or something is lost in it now, and how: "22 stuck". */
  tag: string | null;
  /** How many. */
  lost: number;
  /** Something went through it in this period. */
  isLive: boolean;
  /** Beside its name: how many, and what of them. */
  said: { n: string; of: string }[];
  steps: ReachedStep[];
  /** All its other steps begin where the first one ends. */
  isFan: boolean;
  /** The first and the last day that its steps are drawn over. */
  ends?: readonly [string, string];
  /** Those that stand somewhere in it. */
  underWay: number; done: number;
  /** What one of them is called, for things: "order". */
  one?: string;
};
/** What the wait of its page keeps of a flow. One of visits has a list of another kind. */
export type FlowPlan = { title: string; tag: boolean; acts: number; one: string; visits: boolean; fan: boolean; steps: number | ReachedPlace[] };
export const planOf = ({ title, tag, isFan, steps, one }: Seen, acts: number): FlowPlan => ({ title, tag: tag !== null, acts, one: one ?? "", visits: one === undefined, fan: isFan, steps: placesOf(steps) });

export const kindOf = ({ provider, on = "" }: { provider: boolean; on?: string }): Kind => (provider ? "provider" : on.includes(":") ? kindOfKey(on) : "queue");

export const isStuck = ({ blocker, waiting }: StepNow) => blocker !== null && waiting > 0;
/** The cause, in as few words as there are: who does not answer and how, or when the last one gave up. */
const whyOf = ({ blocker, waiting, failedAt }: StepNow) => (blocker && waiting ? `${blocker.name}: ${blocker.why}` : failedAt ? `last failure ${say.at(failedAt)}` : undefined);

/** "TEMPLATE_MISSING" as people say it. */
const worded = (code: string) => (/^[A-Z][A-Z0-9]*(_[A-Z0-9]+)+$/.test(code) ? spoken(code) : code);
/** Who is in the way of one of them, or what it died of. One that is planned for later is held up by nobody. */
export const causeOf = ({ state, why }: Waiting, { blocker }: StepFile) => (state === "failed" ? worded(why) || "No reason given" : blocker && state !== "scheduled" ? `${blocker.name}: ${blocker.why}` : null);
/** Those that are planned for later: their step does not count them as waiting. */
export const plannedAt = ({ waits }: Pick<StepFile, "waits">) => waits.filter(({ state }) => state === "scheduled").length;
/** Whoever waits the longest needs somebody the most. */
export const longestFirst = <T extends { wait: Pick<Waiting, "since"> }>(all: readonly T[]) => all.toSorted((a, b) => a.wait.since - b.wait.since);
/** What one of them is worth, when the project says it and whoever reads may see it. */
export const amountOf = (facts: readonly ShownFact[] | undefined) => facts?.find(({ kind, hidden }) => kind === "money" && !hidden);
/** How long it has been there, or in how long its step begins. */
export const lengthOf = ({ state, since }: Pick<Waiting, "state" | "since">, now: number) => (state !== "scheduled" ? say.since(since, now) : since > now ? say.ahead(since, now) : "planned");

export function ofThings(process: ProcessNow): Seen {
  const { id, title, one, steps, failed, late, underWay, stuck, finished, ended = [], began, clock } = process;
  return {
    id, title, one, isLive: underWay > 0 || began > 0, underWay, done: finished,
    // One that gave up is said as its step says it, unless others are held as well.
    tag: steps.some(isStuck) ? `${say.count(stuck)} stuck` : failed ? `${say.count(failed)} failed` : late ? `${say.count(late)} late` : null,
    lost: failed || late,
    said: [{ n: say.count(underWay), of: "under way" }, { n: say.count(finished), of: "finished" }, ...(ended.length ? [{ n: say.count(ended.reduce((sum, { count }) => sum + count, 0)), of: "ended" }] : [])],
    isFan: steps.length > 2 && steps.every(({ stage }, i) => stage === Math.min(i, 1)),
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

const through = (began: number, done: number) => (began ? say.share(done / began) : "None");
/** `usual`: what part of them comes to the end on the days before, when it is known. */
export function ofVisits({ id, title, began, done, follow, drop, clock, steps }: VisitFlow, usual?: number | null): Seen {
  const [n, of] = came(began, follow).split(" ");
  return {
    id, title, underWay: 0, done, isLive: began > 0, isFan: false,
    tag: drop ? `Drop at ${drop}` : null, lost: 0,
    said: [{ n: n!, of: of! }, { n: through(began, done), of: usual ? `through, usually ${say.share(usual)}` : "through" }],
    ends: endsOf(steps[0]!, clock),
    steps: stepsOf(steps.map((step, i) => ({ ...step, share: i && steps[i - 1]!.reached ? step.reached / steps[i - 1]!.reached : null, drop: step.label === drop })), clock, follow),
  };
}
/** The same with all that its own page knows. */
export function ofVisitFile(file: VisitFile): Seen {
  const { steps, clock, follow, usual } = file;
  return { ...ofVisits({ ...file, drop: steps.find((step) => step.drop)?.label ?? null }, usual?.through), steps: stepsOf(steps, clock, follow) };
}
