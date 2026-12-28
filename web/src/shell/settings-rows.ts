import type { Permission } from "@server/access/permissions.ts";
import { settingsMenuFn } from "@web/fns/settings.ts";
import { useFn } from "@web/lib/api.ts";
import { usePlan } from "../kit/index.ts";
import { GROUPS, type Section, YOU } from "./places.ts";

const PROJECTS = "/settings/projects";
/** `title`: true while it waits. `toCome`: so many whose names are on their way. `adds`: this person may make one more. */
interface Part { title: string | true; rows: (Section & { isOff?: boolean })[]; toCome: number; adds?: boolean }

/** The rows of Settings, without what this person may not open. Until the server has said, they are those of the last time. */
export function useSettingsRows(): Part[] {
  const { data } = useFn(settingsMenuFn, undefined, { staleTime: 60_000 });
  const plan = usePlan("the menu of Settings", data && { may: data.may, projects: data.projects.length, canCreate: data.canCreate }, { may: [], projects: 0, canCreate: false });
  const mine = (rows: readonly Section[]) => rows.filter(({ right }) => !right || plan.may.includes(right as Permission));
  const projects: Part = { title: "Projects", rows: (data?.projects ?? []).map(({ slug, name, archived }) => ({ label: name, kind: "module", to: `${PROJECTS}/${slug}`, isOff: archived })), toCome: data ? 0 : plan.projects, adds: plan.canCreate };
  const parts: Part[] = [
    { title: data?.company ?? true, rows: mine(GROUPS.organisation), toCome: 0 },
    { title: "Connections", rows: mine(GROUPS.connections), toCome: 0 },
    projects,
    { title: "Data", rows: mine(GROUPS.data), toCome: 0 },
    { title: "You", rows: [YOU], toCome: 0 },
  ];
  return parts.filter(({ rows, toCome, adds }) => rows.length > 0 || toCome > 0 || adds);
}
