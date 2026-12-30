/** Work that gives its values one by one: a `function*`, or an `async function*`, as the answer of a model is read. */
import { ending } from "./ended.ts";
import { quietly } from "./quietly.ts";

type Within = <T>(work: () => T) => T;
type Step = { done?: boolean };
type Steps = Record<"next" | "return" | "throw", ((...given: unknown[]) => Step | Promise<Step>) | undefined>;
const isLater = (value: unknown): value is Promise<any> => typeof (value as { then?: unknown } | null | undefined)?.then === "function";
/** What `function*` and `async function*` give: nothing of it has run yet. A list or a body is a value like any other. */
const isSteps = (value: unknown): value is Steps & object => typeof value === "object" && value !== null && (Symbol.asyncIterator in value || Symbol.iterator in value) && ["next", "return"].every((name) => typeof (value as Record<string, unknown>)[name] === "function");
/** Follows it from inside: the same object, asked for its values by its reader alone, and none of them is held. Its work is what runs while one is asked for. */
function followSteps(steps: Steps & object, within: Within, done: () => void, failed: (error: unknown) => void): void {
  let isOver = false;
  const end = (tell: () => void) => {
    if (isOver) return;
    isOver = true;
    quietly(tell);
  };
  // Also when its reader wants no more: closing it is an end like any other.
  const heard = (step: Step) => (step.done && end(done), step);
  const fell = (error: unknown): never => {
    end(() => failed(error));
    throw error;
  };
  const asking = (ask: NonNullable<Steps["next"]>) => (...given: unknown[]) => {
    const go = () => ask.apply(steps, given);
    if (isOver) return go();
    let step: Step | Promise<Step>;
    try {
      step = within(go);
    } catch (error) {
      return fell(error);
    }
    return isLater(step) ? step.then(heard, fell) : heard(step);
  };
  const names = ["next", "return", "throw"] as const;
  Object.defineProperties(steps, Object.fromEntries(names.flatMap((name) => (steps[name] ? [[name, { value: asking(steps[name]), configurable: true, writable: true }]] : []))));
}
/** `ending`, for work that may be such a one: it is over with the last of its values. `within` is around what runs for each of them. */
export const endingLast = <T>(begin: () => T, work: object, within: Within, done: (value: unknown) => void, failed: (error: unknown) => void): T =>
  ending(begin, work, (value) => (isSteps(value) && Object.isExtensible(value) ? followSteps(value, within, () => done(value), failed) : done(value)), failed);
