/** What Vigie asks of one job of an outbox, in an app that allows it: `allow: { jobs: true }`. */
export const PRESS = "outbox/task";
/** `purge` deletes what failed for good, in an outbox that cannot only leave it. */
export type PressAct = "requeue" | "run-now" | "cancel" | "ignore" | "purge";
/** `seen`: how often the job had run, as whoever asks knew it. `sure`: they were told what is not usual about this one, and want it all the same. */
export type Press = { act: PressAct; id: string; reason: string; seen: number; sure?: boolean };
/** `refused` and `ask` are sentences for whoever asked, and nothing was changed. After `ask` they may press again, `sure`. `gone`: there is no such job any more. */
export type Pressed = { done: true } | { refused: string; gone?: true } | { ask: string };

/** Where a job stands, in the words of Vigie. */
type Standing = "waiting" | "scheduled" | "failed" | "cancelled" | "skipped";
type Can = Partial<Record<PressAct, readonly Standing[]>>;
/** What this outbox can do, to a job that stands where, and for which kinds of job. An app sends it with how its queue stands. */
export type Presses = { can: Can; kinds: readonly string[] };

/** An outbox that cannot leave a job as it is can only delete it. */
export const actFor = (can: Can, act: Exclude<PressAct, "purge">): PressAct => (act === "ignore" && !can.ignore && can.purge ? "purge" : act);
/** Whether it does that to a job that stands there. */
export const canPress = (can: Can, act: Exclude<PressAct, "purge">, state: string): boolean => (can[actFor(can, act)] as readonly string[] | undefined)?.includes(state) ?? false;
