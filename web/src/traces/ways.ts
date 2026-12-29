import type { TraceSum } from "@server/api/trace-list.ts";
import type { TracePage } from "@server/api/trace-page.ts";
import type { Subject } from "@web/lib/subject.ts";

type Act = readonly [of: Subject, label: string];
/** The pages a trace leads to first: what is wrong and the run it is, or else the others of its route. */
export function actsOf({ issue, task, id, route, method }: Pick<TracePage, "issue" | "task" | "id" | "route" | "method">): readonly Act[] {
  const acts: Act[] = [];
  if (issue) acts.push([{ is: "issue", id: issue }, "Open issue"]);
  if (task) acts.push([{ is: "run", id: task, trace: id }, "Open run"]);
  if (!acts.length && route && method) acts.push([{ is: "route", method, route }, "Open route"]);
  return acts;
}

type Order = "new" | "slow" | "failed";
type Kinds = "request" | "job" | "all";
/** What the list shows where the address does not say: the slowest requests, or all of them where there is no request. An address that only has a search was kept before there was a choice: it shows all it finds, the newest first. */
export function firstOf({ q, is, sort, sums, isLive }: { q: string; is: Kinds | undefined; sort: Order | undefined; sums: Readonly<Record<"request" | "all", Pick<TraceSum, "traces">>> | undefined; isLive: boolean }): { shown: Kinds; by: Order } {
  return { by: sort ?? (isLive || q ? "new" : "slow"), shown: is ?? (q || (sums?.request.traces === 0 && sums.all.traces > 0) ? "all" : "request") };
}
