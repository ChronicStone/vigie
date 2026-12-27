import type { Caught } from "@server/api/alerts.ts";

/** Those that are over. What fires now is not judged yet. */
export const past = (caught: readonly Caught[]) => caught.filter(({ to }) => to !== null);
/** It fired often, and nearly nobody ever came: it is its limit that is wrong. */
export const isNoisy = ({ over, right }: { over: number; right: number }) => over > 2 && right / over < 0.34;
