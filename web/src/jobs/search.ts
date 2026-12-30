import { z } from "@web/lib/search.ts";
import { typed } from "@web/lib/words.ts";

const runState = z.enum(["waiting", "running", "failed", "refused", "done"]).optional().catch(undefined);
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

/** Which list of a queue's runs is open, which queues are listed, and what is looked for among them. */
export const queueSearch = z.object({ s: runState, view: z.enum(["blocked", "active"]).optional().catch(undefined), find: typed });
export type QueueSearch = z.infer<typeof queueSearch>;

/** What was searched, sorted or read beside the runs of a queue is on the page of every run now. Undefined where the page of the queue has it. */
export const runsOf = (kind: string, search: RunSearch & QueueSearch) => (search.q || search.by || search.cause || search.at ? { ...search, kind } : undefined);
