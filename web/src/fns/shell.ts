import { createServerFn } from "@tanstack/react-start";
import { dashboards } from "@server/api/dashboards.ts";
import { settingsMenu } from "@server/api/settings-menu.ts";
import { may } from "./auth.ts";

// Every page brings these: what only the pages of Settings ask stays in their own file.
export const dashboardsFn = createServerFn().middleware([may("telemetry:read")]).handler(() => dashboards());
export const settingsMenuFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => settingsMenu(context.actor));
