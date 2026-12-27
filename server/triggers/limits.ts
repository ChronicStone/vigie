import { type Limits } from "./model.ts";

/** What may start an agent once its conditions let it through. What would have happened last month asks the same function. */
const DAY = 86_400_000;
/** The same issue again after a week. One that came back after a fix is another moment, and may start one the same week. */
const AGAIN = 7 * DAY;
/** Of all the triggers of a project together: a release that breaks forty things must not start forty agents. */
export const MOST_IN_ALL = 10;

export type Started = { about: string; kind: string; at: number };
export type Held = "a page" | "own fix" | "same" | "enough today" | "enough in all";
export const HELD: Record<Held | "small", string> = { small: "Under the limit", "a page": "From a page", "own fix": "Its own fix", same: "Same issue", "enough today": "Daily limit", "enough in all": "Project limit" };

export function heldBy(event: Started & { /** The release it began in carries a fix of this same trigger. */ ownFix?: boolean; /** A page said it, as anyone can, and the trigger does not name its service. */ ofPage?: boolean }, { mine, all }: { /** Of this trigger, and of every trigger. */ mine: readonly Started[]; all: readonly Pick<Started, "at">[] }, { aDay }: Limits): Held | null {
  if (event.ofPage) return "a page";
  if (event.ownFix) return "own fix";
  if (mine.some(({ about, kind, at }) => about === event.about && kind === event.kind && event.at - at < AGAIN)) return "same";
  const today = (those: readonly Pick<Started, "at">[]) => those.filter(({ at }) => event.at - at < DAY).length;
  if (today(mine) >= aDay) return "enough today";
  return today(all) >= MOST_IN_ALL ? "enough in all" : null;
}

export type Weighed = Started & { size: number; ownFix?: boolean; ofPage?: boolean };
/** The same rule over a past, the oldest first. `over`: how many customers it takes. Without limits it tells people, and holds nothing back. */
export function heldInPast<E extends Weighed>(events: readonly E[], { over, limits }: { over?: number; limits: Limits | null }): (E & { held: Held | "small" | null })[] {
  const mine: Started[] = [];
  return events.toSorted((a, b) => a.at - b.at).map((event) => {
    const held = over !== undefined && event.size <= over ? "small" : limits && heldBy(event, { mine, all: mine }, limits);
    if (!held) mine.push(event);
    return { ...event, held };
  });
}
