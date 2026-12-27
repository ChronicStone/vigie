import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { mapAsked, mapWays, routeWay, thingWay } from "@server/api/map-ways.ts";
import { trafficMap } from "@server/api/map.ts";
import { may, scoped, scopeIn } from "./auth.ts";

export const trafficMapFn = createServerFn().middleware([may("telemetry:read")]).validator(scopeIn).handler(({ data }) => trafficMap(data));
export const mapAskedFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ callee: z.string(), table: z.string().optional() })).handler(({ data }) => mapAsked(data));
export const mapWaysFn = createServerFn().middleware([may("telemetry:read")]).validator(scopeIn).handler(({ data }) => mapWays(data));
export const routeWayFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ service: z.string(), method: z.string(), route: z.string() })).handler(({ data }) => routeWay(data));
export const thingWayFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ thing: z.string() })).handler(({ data }) => thingWay(data));
