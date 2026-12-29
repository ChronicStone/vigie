import type { Place } from "../../../server/api/map.ts";
import type { Kind } from "../../../web/src/kit/index.ts";
import * as say from "../../../web/src/lib/say.ts";

const SHAPES: Record<Place["kind"], Kind> = { caller: "person", service: "service", module: "module", queue: "queue", worker: "worker", database: "database", table: "database", cache: "cache", provider: "provider" };
const CALLERS: Record<string, Kind> = { "caller:browsers": "browser", "caller:schedules": "clock", "caller:webhooks": "provider" };
export const shapeOf = ({ id, kind }: Pick<Place, "id" | "kind">): Kind => CALLERS[id] ?? SHAPES[kind];

export const total = (values: readonly number[]) => values.reduce((all, one) => all + one, 0);

/** The one figure of a row. In red it is the trouble. */
export function figureOf({ kind, trouble, waiting = 0, calls }: Place, minutes: number): string {
  if (kind === "queue") return say.count(waiting);
  if (trouble?.says === "Silent") return "silent";
  if (trouble?.share !== undefined) return trouble.says === "Refuses" ? `refuses ${say.share(trouble.share)}` : `${say.share(trouble.share)} fail`;
  return say.rate(total(calls) / minutes);
}
