import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { homeFigures, homeList, homeMachines, homeNeeds, homeQueues, homeRelease, homeRoute } from "@server/api/home.ts";
import { may, scoped, scopeIn } from "./auth.ts";

/** What it is held against: the same hours of another day. */
const against = z.enum(["day", "week"]).optional();

export const homeFiguresFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ against })).handler(({ data }) => homeFigures(data));
export const homeReleaseFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), to: z.number().optional() })).handler(({ data }) => homeRelease(data));
export const homeRouteFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ method: z.string(), route: z.string(), against })).handler(({ data }) => homeRoute(data));
export const homeListFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ list: z.enum(["routes", "services", "queries", "providers"]), against })).handler(({ data }) => homeList(data));
export const homeQueuesFn = createServerFn().middleware([may("telemetry:read")]).validator(scopeIn).handler(({ data }) => homeQueues(data));
export const homeMachinesFn = createServerFn().middleware([may("telemetry:read")]).validator(scopeIn).handler(({ data }) => homeMachines(data));
export const homeNeedsFn = createServerFn().middleware([may("telemetry:read")]).validator(scopeIn).handler(({ data, context }) => homeNeeds(data, context.actor));
