import { shellFn } from "@web/fns/explore.ts";
import { useFn } from "@web/lib/api.ts";
import { day } from "@web/lib/say.ts";
import { learnFirst, useScope } from "@web/lib/scope.ts";
import { useEffect } from "react";

export type ShellData = Awaited<ReturnType<typeof shellFn>>;

/** "Jobs before 18 Dec, metrics before 25 Dec": what an upgrade has not counted again yet. */
export const uncountedSaid = (one: ShellData["uncounted"] | undefined) =>
  one ? ([["jobs", one.jobs], ["metrics", one.metrics]] as const).flatMap(([what, from]) => (from ? [`${what} before ${day(Date.parse(`${from}T12:00Z`))}`] : [])).join(", ") : "";

/** Nothing ever came from this environment, as far as the store knows. */
export const isSilent = ({ first, services, isPart, unread }: ShellData) => first === null && !services.length && !isPart && !unread;

/** What stands around every page: who you are, the services, the counts beside the places, and whether telemetry still arrives. */
export function useShellData() {
  const { env } = useScope();
  const shell = useFn(shellFn, { env }, { refetchInterval: ({ state }) => (state.data?.isPart || state.data?.unread || (state.data && isSilent(state.data)) || uncountedSaid(state.data?.uncounted) ? 3_000 : 30_000) });
  const first = shell.data?.first;
  useEffect(() => { if (first) learnFirst(env, first); }, [env, first]);
  return shell;
}
