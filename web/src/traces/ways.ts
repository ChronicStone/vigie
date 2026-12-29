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
