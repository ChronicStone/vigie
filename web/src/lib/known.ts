import { useCallback } from "react";
import { nameIn } from "../../../sdk/json/names.ts";
import { type Layouts, useLayouts } from "./definitions.ts";

/** Work and errors, by every name they go by. */
export type Work = { job?: string; route?: string | readonly string[]; error?: string };
const known = ({ known }: Layouts, kind: keyof Layouts["known"], names: string | readonly string[] | undefined) => {
  const name = nameIn(known[kind], [names ?? []].flat());
  return name === undefined ? undefined : known[kind][name];
};

/** The team that looks after it, as `vigie.job(…, { owner })` says. An error of its own team wins over the job it broke. */
export function useTeam({ job, route, error }: Work): string | undefined {
  const { layouts } = useLayouts();
  return known(layouts, "errors", error)?.owner ?? known(layouts, "jobs", job)?.owner ?? known(layouts, "routes", route)?.owner;
}

/** How long one takes at most, in ms, as `vigie.job(…, { within })` says. 0 when nobody said. */
export function useWithin({ job, route }: Pick<Work, "job" | "route">): number {
  const { layouts } = useLayouts();
  return (known(layouts, "jobs", job) ?? known(layouts, "routes", route))?.within ?? 0;
}
/** The same for a list of many jobs. */
export function useWithinOf(): (job: string) => number {
  const { layouts } = useLayouts();
  return useCallback((job) => known(layouts, "jobs", job)?.within ?? 0, [layouts]);
}
