import type { Tile } from "../../../server/boards/board.ts";
import { asBefore } from "../../../server/boards/names.ts";
import type { Kind } from "../kit/index.ts";

/** What a chart reads, by the shape of its icon. */
const KINDS: Record<string, Kind> = { route: "service", job: "queue", call: "provider", page: "browser", click: "browser", pages: "browser", clicks: "browser", span: "traces", flow: "steps", queues: "queue" };
const READS: Record<string, Kind> = { requests: "service", tasks: "queue", calls: "provider", statements: "database", modelCalls: "agent", logs: "logs" };
/** The same for one written in SQL, by the columns it reads. The first that is there. */
const WRITTEN: readonly [RegExp, Kind][] = [[/\bPeerHost\b/, "provider"], [/\bquery_1m\b|\bDb[A-Z]/, "database"], [/\bTaskKind\b|'task'/, "queue"], [/'request'/, "service"], [/'error'/, "issue"], [/\bspans\b|otel_traces/i, "traces"], [/\bmetrics?\b/i, "chart"]];
export function kindOf(tile: Tile): Kind {
  if ("sql" in tile) return WRITTEN.find(([reads]) => reads.test(tile.sql))?.[1] ?? "logs";
  const { from } = asBefore(tile.ask);
  const is = from.startsWith("all:") ? from.slice(4) : from.slice(0, Math.max(0, from.indexOf(":")));
  return READS[from] ?? KINDS[is] ?? (from.startsWith("metric:") ? (/^metric:(db|postgres|mysql|redis)/.test(from) ? "database" : /queue|waiting/.test(from) ? "queue" : "chart") : from.startsWith("made:") ? "chart" : from.startsWith("probe:") ? "clock" : "steps");
}
