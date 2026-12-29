import type { RunFile } from "@server/api/run-file.ts";

/** The one that says where it stands. It is not always the newest: a run that is over may have been taken again by a worker that died. */
export const lastTry = (run: RunFile) => run.tries[run.told];
/** Its neighbours in the queue: those behind it while it has the slot, those that wait to be tried again as it does, or those before it while it waits for its turn. */
export const othersOf = (run: RunFile) => (!run.others.length ? "" : run.state === "HELD" ? "behind" : run.tries.length ? "also" : "before");
