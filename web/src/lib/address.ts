import { useNavigate } from "@tanstack/react-router";
import { useCallback } from "react";
import type { RootSearch } from "./scope.ts";

type Page = { useSearch: () => unknown; types: { searchSchema: unknown } };
type SaidBy<R extends Page> = R["types"]["searchSchema"] & RootSearch;

/**
 * The state of a page, in its address: a link opens the same view, and nothing else keeps it.
 * `step` is what the reader did, so Back undoes it: a filter, a view, a period. `set` stays on the same step: what the rail shows, what is being typed.
 */
export function useAddress<R extends Page>(route: R) {
  const at = route.useSearch() as SaidBy<R>;
  const navigate = useNavigate();
  // The router would put the lists back where they stood before the step, and the row the keys had just reached with them.
  const go = useCallback((patch: Partial<SaidBy<R>>, replace: boolean) => void navigate({ to: ".", replace, resetScroll: false, search: (now: object) => ({ ...now, ...patch }) } as never), [navigate]);
  const step = useCallback((patch: Partial<SaidBy<R>>) => go(patch, false), [go]);
  const set = useCallback((patch: Partial<SaidBy<R>>) => go(patch, true), [go]);
  return { at, step, set };
}
