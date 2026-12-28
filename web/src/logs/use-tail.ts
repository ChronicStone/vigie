import { useEffect, useEffectEvent, useState } from "react";
import type { LogListRow } from "@server/api/logs.ts";
import { logLinesFn } from "@web/fns/logs.ts";
import { namedProject } from "@web/lib/project.ts";
import type { useHeld } from "@web/lib/held.ts";
import { follow } from "./follow.ts";

export interface Asked { q?: string; level?: string; pattern?: string }

/** The lines that came since `held`, the newest first, each with its `cells`. More of them than a page can hold, and the list begins again, or calls `onTooMany` while somebody reads it. */
export function useTail(asked: Asked, cells: readonly string[], { held, on, again }: Pick<ReturnType<typeof useHeld>, "held" | "on" | "again">, { isReading, onTooMany }: { isReading: boolean; onTooMany: () => void }) {
  const [tail, setTail] = useState<{ of: object; rows: LogListRow[] }>({ of: held, rows: NONE });
  const tooMany = useEffectEvent(() => (isReading ? onTooMany() : again()));
  const { q = "", level = "", pattern = "" } = asked;
  const beside = JSON.stringify(cells);
  useEffect(() => {
    if (!on) return;
    const { env, services } = held;
    const wanted = new URLSearchParams({ env, q, level, pattern, svc: services ?? "", ...(namedProject() && { project: namedProject() }) });
    const wants = JSON.parse(beside) as string[];
    for (const cell of wants) wanted.append("cell", cell);
    return follow({
      stream: new EventSource(`/api/live?${wanted}`),
      since: held.to,
      ask: (span) => logLinesFn({ data: { env, services, ...(q.trim() && { q }), ...(level && { level }), ...(pattern && { pattern }), ...(wants.length && { cells: wants }), ...span } }),
      onLines: (rows) => setTail({ of: held, rows }),
      onTooMany: tooMany,
    });
  }, [on, held, q, level, pattern, beside]);
  return tail.of === held ? tail.rows : NONE;
}
const NONE: LogListRow[] = [];
