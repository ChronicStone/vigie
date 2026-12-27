import { type ActionJson, type AppJson, type DashboardJson, type FlowJson, type ManifestJson, type MonitorJson, type QueryJson, type ScheduleJson, type ToldByJson } from "../../sdk/json/index.ts";
import { appJson, toldByJson } from "./app.ts";
import { checker } from "./checker.ts";
import { actionJson, dashboardJson, flowJson, manifestJson, monitorJson, queryJson, scheduleJson } from "./schemas.ts";

export { type Checked, type Same } from "./checker.ts";

/**
 * Whether JSON from outside has the right shape. What its names refer to is checked where they are looked up, in `server/query`.
 * Each `true` stops compiling as soon as a schema and its type differ.
 */
export const check = {
  query: checker<QueryJson>()(queryJson, true),
  flow: checker<FlowJson>()(flowJson, true),
  monitor: checker<MonitorJson>()(monitorJson, true),
  schedule: checker<ScheduleJson>()(scheduleJson, true),
  dashboard: checker<DashboardJson>()(dashboardJson, true),
  action: checker<ActionJson>()(actionJson, true),
  manifest: checker<ManifestJson>()(manifestJson, true, true),
  app: checker<AppJson>()(appJson, true, true),
  told: checker<ToldByJson>()(toldByJson, true),
};
