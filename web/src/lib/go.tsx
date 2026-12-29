import { Link, useNavigate } from "@tanstack/react-router";
import { useCallback, type AnchorHTMLAttributes, type ReactNode, type Ref } from "react";
import type { RootSearch } from "./scope.ts";
import { type Subject, toOf } from "./subject.ts";

/** A link to an address that comes from a table, not from the code. The environment, the period and the services follow by themselves. */
export function Go({ to, search, children, ...rest }: { to: string; search?: Record<string, unknown>; children?: ReactNode; ref?: Ref<HTMLAnchorElement> } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  // Exact, or the router would call the first tab of a place current on every page under it.
  return <Link to={to as never} search={search as never} activeOptions={{ exact: true, includeSearch: false }} {...rest}>{children}</Link>;
}

export function useGo() {
  const navigate = useNavigate();
  return useCallback((to: string, search?: Record<string, unknown>) => void navigate({ to, search } as never), [navigate]);
}

/** Opens the page of a thing, for a row that is pressed: `onOpen={(id) => open({ is: "run", id })}`. */
export function useOpen() {
  const go = useGo();
  return useCallback((of: Subject, /** Where it was, when it is not of the period on screen. */ period?: { from: number; to: number }) => { const { to, search } = toOf(of); go(to, { ...search, ...period }); }, [go]);
}

/** Changes what the page is about, as a step that the back button undoes: a period, a zoom, an environment, a filter. `"over"` the last one instead: a letter that is typed is no step. */
export function useStep() {
  const navigate = useNavigate();
  return useCallback((patch: RootSearch & Record<string, unknown>, how?: "over") => void navigate({ to: ".", replace: how === "over", search: (now: Record<string, unknown>) => ({ ...now, ...patch }) } as never), [navigate]);
}

/** For a chart: the part someone pulls out of it becomes the period of the page, so its link shows the same and "Reset zoom" is in the bar. */
export function useZoom() {
  const step = useStep();
  return useCallback((span: readonly [number, number] | null) => step(span ? { from: Math.round(span[0]), to: Math.round(span[1]), live: undefined } : { from: undefined, to: undefined }), [step]);
}
