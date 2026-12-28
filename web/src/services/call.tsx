import type { RouteCall } from "@server/api/time-lanes.ts";
import { at, clock, length, times } from "@web/lib/say.ts";
import { toOf } from "@web/lib/subject.ts";
import { Read, TimeLanes } from "../kit/index.ts";

/** 4 calls, 31 queries. */
export const manyOf = (n: number, kind: string) => times(n, kind === "database" ? "query" : kind === "queue" ? "job" : "call");

/** What one request waited for. `call`: null when none of them left a trace. `one`: which one it is, when it did not fail. */
export function CallLanes({ label, call, one = "Slowest" }: { label: string; call: RouteCall | null; one?: string }) {
  return <TimeLanes label={label} of={call?.lanes ?? null} format={length} many={manyOf} open={(step) => ({ to: toOf({ is: "trace", id: call!.trace }).to, search: { span: step } })}
    about={call && <><small>{call.hasFailed ? "Failed" : one}</small>{at(call.at).includes(":") ? clock(call.at, "second") : at(call.at, "full")}<Read as="status">{String(call.status)}</Read></>} />;
}
