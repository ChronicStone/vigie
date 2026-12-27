import type { Priority } from "@server/api/reliability.ts";
import { Hidden, Rank, Tooltip } from "../kit/index.ts";

export const PRIORITIES = { high: "High", medium: "Medium", low: "Low" } as const satisfies Record<Priority, string>;
/** How many steps are lit. */
export const RANK = { high: 3, medium: 2, low: 1 } as const satisfies Record<Priority, number>;

/** The priority someone gave, as three steps. The word is under the pointer, and in the issue. */
export function PriorityMark({ priority }: { priority: Priority }) {
  return <Tooltip content={`${PRIORITIES[priority]} priority`}><span><Rank value={RANK[priority]} /><Hidden>{PRIORITIES[priority]}</Hidden></span></Tooltip>;
}
/** The head of its column. Once sorted, the arrow takes the place of the steps. */
export function PriorityHead({ sorted }: { sorted: boolean }) {
  return sorted ? <><span role="img" aria-label="Priority" />{"\u200b"}</> : <Tooltip content="Priority"><span><Rank value={3} quiet /><Hidden>Priority</Hidden></span></Tooltip>;
}
