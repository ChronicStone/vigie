import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { addHeartbeat, dropHeartbeat, heartbeatIn, pauseHeartbeat, renewHeartbeat } from "@server/api/heartbeats.ts";
import { addMarker, changeMarker, markers, type MarkerChange, type NewMarker, removeMarker } from "@server/api/markers.ts";
import { may } from "./auth.ts";

const oneIn = z.object({ id: z.string() });
const text = z.record(z.string(), z.unknown());

export const markersFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), from: z.number(), to: z.number() })).handler(({ data }) => markers(data));
export const addMarkerFn = createServerFn({ method: "POST" }).middleware([may("releases:write")]).validator((data: NewMarker) => text.parse(data) as NewMarker).handler(({ data, context }) => addMarker(data, context.actor));
export const changeMarkerFn = createServerFn({ method: "POST" }).middleware([may("releases:write")]).validator((data: MarkerChange) => text.parse(data) as MarkerChange).handler(({ data, context }) => changeMarker(data, context.actor));
export const removeMarkerFn = createServerFn({ method: "POST" }).middleware([may("releases:write")]).validator(oneIn).handler(({ data, context }) => removeMarker(data, context.actor));

export const addHeartbeatFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(heartbeatIn).handler(({ data, context }) => addHeartbeat(data, context.actor));
export const pauseHeartbeatFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(oneIn.extend({ paused: z.boolean() })).handler(({ data, context }) => pauseHeartbeat(data, context.actor));
export const renewHeartbeatFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(oneIn).handler(({ data, context }) => renewHeartbeat(data, context.actor));
export const dropHeartbeatFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(oneIn).handler(({ data, context }) => dropHeartbeat(data, context.actor));
