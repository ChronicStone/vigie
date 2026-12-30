/** What goes wrong in the queue itself, and not in the work: its library goes on, and says it to nobody. */
import { type Log, openOwn, sendLine } from "./recorder.ts";

const lasting = (ms: number) => (ms < 1_000 ? `${ms} ms` : ms < 120_000 ? `${Math.round(ms / 1_000)} s` : `${Math.round(ms / 60_000)} min`);

/** The worker could not say that it still has this job. When that lasts, another one takes it, and the work is done twice. */
export function missedBeat(log: Log | undefined, { why, isLost }: { why?: string; isLost?: boolean }) {
  if (!log) return;
  const { failures = 0 } = (log.getContext().heartbeat ?? {}) as { failures?: number };
  log.set({ heartbeat: { failures: failures + (why ? 1 : 0), ...(why && { why }), ...(isLost && { lost: true }) } });
  log.setLevel("warn");
}

export type Outage = { fails(why: string, step?: string): void; works(step?: string): void };
/**
 * A queue that cannot be reached fails each time it is looked at. It is one outage, from the first failure until every step
 * works again, and its end is what nobody hears. `saysStart`: nothing else says that it began. `least`: a shorter one is
 * the network changing its mind.
 */
export function outageOf(what: string, { queue, saysStart = false, least = 0 }: { queue?: string; saysStart?: boolean; least?: number } = {}): Outage {
  const failing = new Set<string>();
  let [since, why, hasSaid] = [0, "", false];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tell = (level: "warn" | "error" | undefined, action: string, message: string, more: object = {}) => {
    // Of no request and no run, whatever goes on here.
    const line = openOwn({ action, message, ...(queue && { queue }), outage: { startedAt: new Date(since).toISOString(), why, ...more } });
    if (level) line.setLevel(level);
    sendLine(line);
  };
  const begins = () => void ((hasSaid = true), saysStart && tell("error", "queue.down", `${what} cannot be reached: ${why}`));
  return {
    fails(reason, step = "") {
      const isFirst = !failing.size;
      failing.add(step);
      if (!isFirst) return;
      [since, why, hasSaid] = [Date.now(), reason, false];
      if (!least) return begins();
      timer = setTimeout(begins, least);
      (timer as { unref?: () => void }).unref?.();
    },
    works(step = "") {
      if (!failing.delete(step) || failing.size) return;
      clearTimeout(timer);
      const ms = Date.now() - since;
      if (hasSaid) tell(undefined, "queue.back", `${what} works again, after ${lasting(ms)}: ${why}`, { ms });
    },
  };
}
