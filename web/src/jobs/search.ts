import { z } from "@web/lib/search.ts";
import { typed } from "@web/lib/words.ts";

const runState = z.enum(["waiting", "running", "failed", "done"]).optional().catch(undefined);
/** What a list of runs shows, in its address. */
export const runSearch = z.object({
  s: runState,
  q: typed,
  by: z.enum(["oldest", "next", "newest", "grouped", "slowest"]).optional().catch(undefined),
  /** The error that is open, when they are grouped. */
  cause: z.string().optional().catch(undefined),
  /** The run in the rail. */
  at: z.string().optional().catch(undefined),
});
export type RunSearch = z.infer<typeof runSearch>;

/** Which list of a queue's runs is open, and what is looked for among the queues. */
export const queueSearch = z.object({ s: runState, find: typed });
export type QueueSearch = z.infer<typeof queueSearch>;
