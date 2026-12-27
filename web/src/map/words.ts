import type { Place } from "@server/api/map.ts";
import type { Kind } from "../kit/index.ts";
import * as say from "@web/lib/say.ts";

const SHAPES: Record<Place["kind"], Kind> = { caller: "person", service: "service", module: "module", queue: "queue", worker: "worker", database: "database", table: "database", cache: "cache", provider: "provider" };
const CALLERS: Record<string, Kind> = { "caller:browsers": "browser", "caller:schedules": "clock", "caller:webhooks": "provider" };
export const shapeOf = ({ id, kind }: Pick<Place, "id" | "kind">): Kind => CALLERS[id] ?? SHAPES[kind];

export const total = (values: readonly number[]) => values.reduce((all, one) => all + one, 0);
const MINUTE = 60_000;
/** "41 min", "3 h 21 min": how long it has lasted, never under one minute. */
export const lasts = (from: number, to: number) => say.length(Math.max(1, Math.round((to - from) / MINUTE)) * MINUTE);

/** The one figure of a row. In red it is the trouble. */
export function figureOf({ kind, trouble, waiting = 0, calls }: Place, minutes: number): string {
  if (kind === "queue") return say.count(waiting);
  if (trouble?.says === "Silent") return "silent";
  if (trouble?.share !== undefined) return trouble.says === "Refuses" ? `refuses ${say.share(trouble.share)}` : `${say.share(trouble.share)} fail`;
  return say.rate(total(calls) / minutes);
}

/** "order:order_7781" is Order 7781. A route stays as it is. */
export const titleOf = (thing: string) => {
  const cut = thing.indexOf(":");
  if (cut < 1 || thing.includes(" ") || thing.startsWith("/")) return thing;
  const kind = thing.slice(0, cut);
  return `${kind[0]!.toUpperCase()}${kind.slice(1)} ${thing.slice(cut + 1).replace(`${kind}_`, "")}`;
};
