import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { routeList, routePage, turnedAway } from "@server/api/routes.ts";
import { routeCall } from "@server/api/time-lanes.ts";
import { may, scoped } from "./auth.ts";

export const routeListFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({})).handler(({ data }) => routeList(data));
export const routePageFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ method: z.string(), route: z.string(), calls: z.enum(["slow", "failed", "latest", "queries"]).optional() })).handler(({ data }) => routePage(data));
export const turnedAwayFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ which: z.enum(["refused", "unknown"]) })).handler(({ data }) => turnedAway(data));
export const routeCallFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ method: z.string(), route: z.string(), failed: z.boolean().optional() })).handler(({ data }) => routeCall(data));
