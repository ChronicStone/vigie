import { useMemo } from "react";
import type { EventTable } from "@server/api/events.ts";
import { eventFiguresFn, eventTableFn } from "@web/fns/events.ts";
import { useFn } from "@web/lib/api.ts";
import type { useHeld } from "@web/lib/held.ts";
import { usePlan } from "../kit/index.ts";
import type { Parting } from "./facets.tsx";

/** These have a list or a column on every page of lines. */
const LISTED = new Set(["kind", "operation", "level", "service", "service.name", "version", "route", "route.pattern"]);
const TOOK = new Set(["durationMs", "duration"]);
const NONE: readonly string[] = [];

/** What is known of the events when they are all of one kind: what sets them apart, how their main number spreads, and the fields that stand beside each line. `kind` left out: the lines are of several, and nothing is asked. */
export function useOneKind(kind: string | undefined, seen: ReturnType<typeof useHeld>["seen"], asked: { q?: string; level?: string; pattern?: string }, cols: string | undefined) {
  const enabled = kind !== undefined;
  const table = useFn(eventTableFn, { ...seen, ...asked }, { enabled, refetchInterval: false, staleTime: 60_000 });
  const of = enabled ? table.data : undefined;
  const rail = useMemo(() => of?.rail.filter((field) => !LISTED.has(field)), [of]);
  const figures = useFn(eventFiguresFn, { ...seen, ...asked, rail: rail ?? [], main: of?.main ?? null }, { enabled: of !== undefined, refetchInterval: false, moves: ["rail"] }).data;
  const found = enabled && figures ? figures.rail.filter(({ values }) => values.length > 0) : undefined;
  const names = usePlan(`what parts ${kind}`, found?.map(({ field }) => field), rail);
  const fields = useMemo(() => fieldsOf(of, cols), [of, cols]);
  return { of, figures: enabled ? figures : undefined, fields, /** Left out: not known yet, not even their names. */ partings: !enabled ? [] : (found?.map(({ field, values }): Parting => ({ field, values })) ?? names?.map((field): Parting => ({ field }))) };
}

/** The columns this person chose, or those kept for everyone, or else the number these events are about when no column has it. */
function fieldsOf(of: EventTable | undefined, cols: string | undefined) {
  const chosen = cols !== undefined ? cols.split(",").filter(Boolean) : !of ? NONE : of.by === "everyone" ? of.columns : of.main && !TOOK.has(of.main) ? [of.main] : NONE;
  return chosen.map((field) => ({ field, isNumber: of?.fields.find((one) => one.field === field)?.is === "number" }));
}
