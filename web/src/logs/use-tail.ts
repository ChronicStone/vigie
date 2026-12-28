import { useEffect, useEffectEvent, useState } from "react";
import type { LogListRow } from "@server/api/logs.ts";
import { logLinesFn } from "@web/fns/logs.ts";
import { namedProject } from "@web/lib/project.ts";
import { useHeld } from "@web/lib/held.ts";
import { follow } from "./follow.ts";

export interface Asked { q?: string; level?: string; pattern?: string }

/** The stored lines are asked over `held`, their counts over `seen`. `live` are the lines that came since, the newest first. More of them than a page can hold, and the list begins again, or calls `onTooMany` while somebody reads it. */
export function useTail(asked: Asked, { isReading, onTooMany }: { isReading: boolean; onTooMany: () => void }) {
  const { held, seen, on, again } = useHeld(asked);
  const [tail, setTail] = useState<{ of: object; rows: LogListRow[] }>({ of: held, rows: NONE });
  const tooMany = useEffectEvent(() => (isReading ? onTooMany() : again()));
  const { q = "", level = "", pattern = "" } = asked;
  useEffect(() => {
    if (!on) return;
    const { env, services } = held;
    const wanted = new URLSearchParams({ env, q, level, pattern, svc: services ?? "", ...(namedProject() && { project: namedProject() }) });
    return follow({
      stream: new EventSource(`/api/live?${wanted}`),
      since: held.to,
      ask: (span) => logLinesFn({ data: { env, services, ...(q.trim() && { q }), ...(level && { level }), ...(pattern && { pattern }), ...span } }),
      onLines: (rows) => setTail({ of: held, rows }),
      onTooMany: tooMany,
    });
  }, [on, held, q, level, pattern]);
  return { held, seen, live: tail.of === held ? tail.rows : NONE };
}
const NONE: LogListRow[] = [];
