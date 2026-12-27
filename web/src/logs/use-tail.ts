import { useEffect, useState } from "react";
import type { LogListRow } from "@server/api/logs.ts";
import { logLinesFn } from "@web/fns/logs.ts";
import { namedProject } from "@web/lib/project.ts";
import { useHeld } from "@web/lib/held.ts";
import { follow } from "./follow.ts";

export interface Asked { q?: string; level?: string; pattern?: string }

/** The stored lines are asked over `held`, their counts over `seen`. `live` are the lines that came since, the newest first. */
export function useTail(asked: Asked) {
  const { held, seen, on, again } = useHeld(asked);
  const [tail, setTail] = useState<{ of: object; rows: LogListRow[]; fresh: number }>({ of: held, rows: NONE, fresh: 0 });
  const { q = "", level = "", pattern = "" } = asked;
  useEffect(() => {
    if (!on) return;
    const { env, services } = held;
    const wanted = new URLSearchParams({ env, q, level, pattern, svc: services ?? "", ...(namedProject() && { project: namedProject() }) });
    return follow({
      stream: new EventSource(`/api/live?${wanted}`),
      since: held.to,
      ask: (span) => logLinesFn({ data: { env, services, ...(q.trim() && { q }), ...(level && { level }), ...(pattern && { pattern }), ...span } }),
      onLines: (rows, fresh) => setTail({ of: held, rows, fresh }),
      onTooMany: again,
    });
  }, [on, held, q, level, pattern, again]);
  const mine = tail.of === held;
  return { held, seen, live: mine ? tail.rows : NONE, fresh: mine && on ? tail.fresh : 0 };
}
const NONE: LogListRow[] = [];
