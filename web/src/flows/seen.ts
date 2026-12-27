import type { ProcessNow, StepNow } from "@server/api/process-board.ts";
import type { VisitFile, VisitFlow } from "@server/api/visits.ts";
import * as say from "@web/lib/say.ts";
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
  began: number; done: number;
};

const KINDS: Record<string, Kind> = { page: "browser", click: "module", route: "service", job: "queue", event: "message", span: "traces", call: "provider", all: "logs" };
const kindOfKey = (key: string): Kind => KINDS[key.slice(0, key.indexOf(":"))] ?? "steps";
export const kindOf = ({ provider, on = "" }: { provider: boolean; on?: string }): Kind => (provider ? "provider" : on.includes(":") ? kindOfKey(on) : "queue");
export { kindOfKey };

export const isStuck = ({ blocker, waiting }: StepNow) => blocker !== null && waiting > 0;
const both = (...parts: (string | false)[]) => parts.filter(Boolean).join(", ");

export function ofThings(process: ProcessNow): Seen {
  const { id, title, steps, failed, late, underWay, stuck, finished, usual, since, trend, began, noun, one } = process;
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
    steps: steps.map((step): ReachedStep => {
      const { kind, label, through, waiting, failed: gone } = step;
      return { id: kind, label, reached: through, share: null, ...(waiting + gone > 0 && { there: { count: waiting + gone, says: both(waiting > 0 && `${say.count(waiting)} ${isStuck(step) ? "stuck" : "waiting"}`, gone > 0 && `${say.count(gone)} failed`), bad: isStuck(step) || !waiting } }) };
    }),
  };
}

export const came = (n: number, follow: VisitFlow["follow"]) => (follow === "user" ? say.times(n, "person", "people") : say.times(n, "visit"));
/** A week worked out for one day is no exact number. */
const about = (n: number) => `usually ${say.count(n < 100 ? Math.round(n) : Number(n.toPrecision(3)))}`;
const through = (began: number, done: number) => (began ? say.share(done / began) : "None");

export function ofVisits(flow: VisitFlow): Seen {
  const { id, title, began, done, follow, drop } = flow;
  return {
    id, title, began, done, isBad: drop !== null, isLive: began > 0,
    tag: drop ? { bad: true, says: `Drop at ${drop}` } : null,
    said: [came(began, follow), ...(began ? [`${through(began, done)} through`] : [])],
    figures: [
      { id: "through", label: "Through", value: through(began, done), tone: drop ? "bad" : undefined },
      { id: "began", label: follow === "user" ? "People" : "Visits", value: say.count(began) },
      { id: "done", label: flow.steps.at(-1)!.label, value: say.count(done) },
    ],
    steps: flow.steps.map(({ name, label, reached }, i) => ({ id: name, label, reached, share: i && flow.steps[i - 1]!.reached ? reached / flow.steps[i - 1]!.reached : null, drop: label === drop })),
  };
}

/** The same with all that its own page knows: what is usual, and its curves. */
export function ofVisitFile(file: VisitFile): Seen {
  const { series, usual, began, done, took, steps, follow } = file;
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
    steps: steps.map(({ name, label, reached, share, drop: lost }) => ({ id: name, label, reached, share, drop: lost })),
  };
}
