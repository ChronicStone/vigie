import { useCallback, useState } from "react";
import { useScope } from "./scope.ts";

/**
 * The time a list is about. It stands still while you read, whatever the clock does, and starts again when what is asked changes or when Live is pressed.
 * `held` is where it began, `seen` moves with the clock while live.
 */
export function useHeld(asked: unknown) {
  const { params, live: on, range, custom } = useScope();
  const key = JSON.stringify([params.env, params.services, range, custom && [params.from, params.to], asked]);
  const [now, setNow] = useState({ key, on, held: params, seen: params });
  if (now.key !== key || (on && !now.on)) setNow({ key, on, held: params, seen: params });
  else if (on !== now.on || (on && now.seen !== params)) setNow({ ...now, on, seen: on ? params : now.seen });
  /** From this moment on, as when Live is pressed. */
  const again = useCallback(() => setNow((last) => ({ ...last, on: false })), []);
  return { held: now.held, seen: now.seen, on, again };
}

type Span = ReturnType<typeof useHeld>["seen"];
/** The period of a list that asks for its pages again as the clock moves: it stands still while somebody reads further down, or the rows under their eyes would leave. */
export function useStill(seen: Span, isReading: boolean): Span {
  const [last, setLast] = useState(seen);
  if (!isReading && last !== seen) setLast(seen);
  return isReading ? last : seen;
}
/** The pages of a list with the newest rows before them, each once. */
export function withNewest<T extends { id: string }>(newest: readonly T[] | undefined, pages: readonly { rows: readonly T[] }[] | undefined): T[] | undefined {
  return pages && [...new Map([...(newest ?? []), ...pages.flatMap(({ rows }) => rows)].map((row) => [row.id, row])).values()];
}
