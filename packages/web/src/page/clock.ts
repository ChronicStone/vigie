import { type Entry } from "./early.ts";

/**
 * This file comes after the page, and reads what happened before it in order. Until it has caught up, the time and the
 * address are those of what it reads, and what it plans happens in between: so it says what it would have said from the start.
 */
let at: number | undefined;
let path: string | undefined;
type Planned = { at: number; run: () => void };
let planned: Planned[] = [];

export const now = () => at ?? performance.now();
export const here = () => path ?? location.pathname;
export const isLive = () => at === undefined;

/** Gives what calls it off. */
export function later(run: () => void, ms: number) {
  const one = { at: now() + ms, run };
  if (isLive()) setTimeout(() => one.run(), ms);
  else planned.push(one);
  return () => void (one.run = () => {});
}

export function rewind(address: string) {
  [at, path] = [0, address];
}
/** Up to a moment. */
function pass(to: number) {
  for (;;) {
    const next = planned.reduce<Planned | undefined>((first, one) => (one.at <= to && !(first && first.at <= one.at) ? one : first), undefined);
    if (!next) break;
    planned.splice(planned.indexOf(next), 1);
    at = Math.max(at!, next.at);
    next.run();
  }
  at = Math.max(at!, to);
}
/** A task as short as this holds nobody up, on a slow phone too. */
const TASK = 8;
export function relive(entries: Entry[], each: (entry: Entry) => void, over: () => void) {
  const step = () => {
    const until = performance.now() + TASK;
    for (let entry; (entry = entries.shift()); ) {
      pass(entry[1]);
      path = entry[2];
      // One that goes wrong takes no other with it.
      try {
        each(entry);
      } catch {}
      if (performance.now() > until) return void setTimeout(step);
    }
    pass(performance.now());
    at = path = undefined;
    for (const one of planned) setTimeout(() => one.run(), one.at - performance.now());
    planned = [];
    over();
  };
  step();
}
