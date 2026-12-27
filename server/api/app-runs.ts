import { appDb, readOnly } from "../lib/appdb.ts";
import { registry } from "../extensions/index.ts";
import { mirrorFresh, pendingFromMirror } from "../mirror.ts";

/** What the app itself says about its runs: how long one may wait, how many go at once, and those no worker took yet. */
export type RunState = "DONE" | "WAITING" | "FAILED" | "RUNNING" | "QUEUED" | "SCHEDULED" | "HELD" | "CANCELLED" | "SKIPPED";
export type RunRow = { id: string; kind: string; key: string; accountId: string; attempts: number; last: number; duration: number; worker: string; code: string; integration: string; traceId: string; state: RunState };

export const LATE_SECONDS = () => registry.catalog.lateAfterSeconds ?? 300;
/** Runs one worker takes at once, when the app declares it for its queues. */
export const slots = () => Object.values(registry.catalog.tasks).reduce((sum, { concurrency }) => sum + (concurrency ?? 0), 0) || null;

export async function pendingFromApp(kind: string | undefined, limit: number): Promise<RunRow[]> {
  if (!appDb()) return [];
  try {
    if (mirrorFresh()) {
      const now = Date.now();
      return (await pendingFromMirror(kind, limit)).map((r) => ({ id: r.id, kind: r.kind, key: r.key, attempts: r.attempts, last: r.runAt, duration: 0, worker: "", code: "", accountId: r.accountId, integration: registry.catalog.tasks[r.kind]?.integration ?? "", traceId: r.traceId, state: r.state === "RUNNING" ? "RUNNING" : r.runAt > now ? "SCHEDULED" : "QUEUED" }) as RunRow);
    }
    const rows = await readOnly<{ id: string; kind: string; key: string; state: string; attempts: number; runAt: string }>(`SELECT id, kind, key, state, attempts, "runAt" FROM task WHERE state IN ('QUEUED', 'RUNNING') ${kind ? "AND kind = $1" : ""} ORDER BY "runAt" LIMIT ${limit}`, kind ? [kind] : [], 5000);
    const now = Date.now();
    return rows.map((r) => {
      const at = new Date(r.runAt).getTime();
      return { id: String(r.id), kind: r.kind, key: r.key, attempts: r.attempts, last: at, duration: 0, worker: "", code: "", accountId: "", integration: registry.catalog.tasks[r.kind]?.integration ?? "", traceId: "", state: r.state === "RUNNING" ? "RUNNING" : at > now ? "SCHEDULED" : "QUEUED" };
    });
  } catch {
    return [];
  }
}
