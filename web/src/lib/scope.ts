import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { z } from "@web/lib/search.ts";
import { clock, useNow } from "./clock.ts";

export const RANGES = { "15m": 900_000, "1h": 3_600_000, "6h": 21_600_000, "24h": 86_400_000, "7d": 7 * 86_400_000, "30d": 30 * 86_400_000 } as const;
export type Range = keyof typeof RANGES;
/** A name the project's telemetry carries, such as PRD. */
type Env = string;
/** `first`: when its first event came. */
export type Environment = { key: Env; label: string; /** A mistake is felt there: the main one. */ protected?: boolean; first?: number | null };

/** Those of the project on screen that this person may read. Known before the first query. */
let known: Environment[] = [{ key: "PRD", label: "Prod" }];
/** What was never connected: "No site connected", and where when there are several places to connect one. */
export const notConnected = (what: string, env: string) => `No ${what} connected${known.length > 1 ? ` in ${envLabel(env)}` : ""}`;
export const environments = () => known;
export const envLabel = (env: Env) => known.find(({ key }) => key === env)?.label ?? env;
export function setEnvironments(list: Environment[]) {
  if (list.length) known = list;
}

/** What an environment sent for the first time while the page was open. */
export function learnFirst(env: Env, first: number | null) {
  known = known.map((one) => (one.key === env ? { ...one, first } : one));
}

const [MINUTE, SHORTEST] = [60_000, 5 * 60_000];
/** Where a period that ends now begins. An application younger than the period begins with its first event, so a page is never an empty hour with a sliver at its end. */
export function beginning(now: number, period: number, first: number | null | undefined) {
  if (!first || first <= now - period) return now - period;
  return Math.min(Math.floor(first / MINUTE) * MINUTE, now - Math.min(SHORTEST, period));
}

/** The global scope lives in the URL, so any link opens the same view. */
export const rootSearch = z.object({
  /** Its short name. Said only when there are several. */
  project: z.string().optional().catch(undefined),
  env: z.string().optional().catch(undefined),
  range: z.enum(["15m", "1h", "6h", "24h", "7d", "30d"]).optional().catch(undefined),
  from: z.number().optional().catch(undefined),
  to: z.number().optional().catch(undefined),
  svc: z.string().optional().catch(undefined),
  live: z.boolean().optional().catch(undefined),
});
export type RootSearch = z.infer<typeof rootSearch>;

const STORED = "vigie.range";
function storedRange(): Range | null {
  try {
    const value = localStorage.getItem(STORED);
    return value && value in RANGES ? (value as Range) : null;
  } catch {
    return null;
  }
}
export function rememberRange(range: Range) {
  try {
    localStorage.setItem(STORED, range);
  } catch {}
}

const rangeOf = ({ range }: RootSearch): Range => range ?? storedRange() ?? "1h";
const isCustom = ({ from, to }: RootSearch) => Boolean(from && to);
/** Before each page, and at each change of its address. One with an end of its own stands still, where the page reads it. */
export function followPeriod(search: RootSearch, hasPeriod: boolean) {
  clock.setPace(hasPeriod && isCustom(search) ? null : RANGES[rangeOf(search)], Boolean(search.live));
  clock.wake();
}

export function useScope() {
  const search = useSearch({ strict: false }) as RootSearch;
  const live = Boolean(search.live);
  const now = useNow();
  const range = rangeOf(search);
  const custom = isCustom(search);
  const to = custom ? search.to! : now;
  const { key: env, first } = known.find(({ key }) => key === search.env) ?? known[0]!;
  const from = custom ? search.from! : beginning(now, RANGES[range], first);
  const services = search.svc ?? "";
  const params = useMemo(() => ({ env, from, to, services: services || undefined }), [env, from, to, services]);
  /** The same while only the time goes on: what somebody chose in it still holds. */
  const place = `${search.project ?? ""} ${env} ${custom ? `${from} ${to}` : range} ${services}`;
  return { env, range: custom ? ("custom" as const) : range, from, to, custom, live, services, params, place };
}

/** What a page without a period reads: this moment. The address keeps the period of the page before, for whoever goes back to it. */
export function usePresent() {
  const { env } = useScope();
  const to = useNow();
  return { env, from: to - RANGES["1h"], to };
}

export function useSetScope() {
  const navigate = useNavigate();
  return useCallback(
    (patch: RootSearch) => {
      void navigate({ to: ".", replace: true, search: (prev: Record<string, unknown>) => ({ ...prev, ...patch }) } as never);
    },
    [navigate],
  );
}
