/** One event around any piece of work outside a request. In it, that event is the one that goes on. */
import { idsOf, spanIn } from "./otel.ts";
import { quietly } from "./quietly.ts";
import { type Log, recorder, runEnds, sendLine } from "./recorder.ts";
import { type Wire } from "./runtime.ts";
import { ends } from "./work.ts";

export async function runWithEvent<Result>(event: Wire, execute: (log: Log) => Result | Promise<Result>): Promise<Result> {
  const began = performance.now();
  const log = recorder().open({ ...event, ...idsOf(spanIn()) });
  return recorder().within(log, async () => {
    try {
      return await execute(log);
    } catch (error) {
      runEnds(log, error);
      quietly(() => log.error(error instanceof Error ? error : new Error(String(error))));
      throw error;
    } finally {
      quietly(() => {
        runEnds(log);
        ends(log);
        const { durationMs = Math.round(performance.now() - began) } = log.getContext() as { durationMs?: number };
        log.set({ durationMs });
        sendLine(log, { _durationMs: durationMs });
      });
    }
  });
}
