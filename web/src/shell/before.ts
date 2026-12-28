import type { Part } from "@server/api/last.ts";
import { lastOfFn } from "@web/fns/last.ts";
import { type AnyFn, type Extra, useScoped } from "@web/lib/api.ts";
import { at } from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";

const MINUTE = 60_000;
const DAY = 86_400_000;

/**
 * What a list with nothing in its period shows under it: the same question, asked of the day that ends with the last one, or where the period begins.
 * `part`: what the list is made of, as in its `<Nothing>`. `isEmpty`: the period has none, before anything is looked for in it.
 * `days`: how far back, for a list that is looked through: what one looks for is rarer than the rest.
 */
export function useBefore<F extends AnyFn>(fn: F, extra: Extra<F>, { part, entity, isEmpty, days = 1 }: { part: Part; /** Which kind of thing, or the runs of which job. */ entity?: string; isEmpty: boolean; days?: number }) {
  const { services, from } = useScope();
  const newest = useScoped(lastOfFn, { part, entity }, { enabled: isEmpty && !services, refetchInterval: false });
  const last = newest.data?.last ?? 0;
  const to = last && last < from ? last + MINUTE : from;
  // A minute more: the last good answer of a page is looked for by its length, and this is never one of a period.
  const period = { from: to - days * DAY - MINUTE, to };
  const asked = useScoped(fn, { ...extra, ...period }, { enabled: isEmpty && (services !== "" || last > 0), refetchInterval: false, staleTime: Infinity });
  return isEmpty && asked.data ? { data: asked.data, says: `Before ${at(from, "full")}`, period } : undefined;
}
