import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import * as api from "@server/api/definitions.ts";
import { SCREENS, type ScreenName } from "../../../sdk/screens.ts";
import { may, scoped } from "./auth.ts";

const NAMES = ["dashboard", ...(Object.keys(SCREENS) as ScreenName[])] as const;
const place = z.array(z.union([z.string(), z.number()])).max(40);
const subject = { screen: z.enum(NAMES), id: z.string().optional(), name: z.string().optional() };

export const layoutsFn = createServerFn({ method: "GET" }).middleware([may("telemetry:read")]).handler(({ context }) => api.layouts(context.actor));
export const fillScreenFn = createServerFn({ method: "GET" }).middleware([may("telemetry:read")]).validator(scoped({ ...subject, only: place.optional() })).handler(({ data, context }) => api.fillScreen(data, context.actor));
export const askBlockFn = createServerFn({ method: "GET" }).middleware([may("telemetry:read")]).validator(scoped({ at: place, subject: z.object(subject).optional() })).handler(({ data, context }) => api.askBlock(data, context.actor));
export const flowBlockFn = createServerFn({ method: "GET" }).middleware([may("telemetry:read")]).validator(scoped({ id: z.string() })).handler(({ data, context }) => api.flowBlock(data, context.actor));
export const thingBriefsFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), things: z.array(z.object({ entity: z.string(), id: z.string() })).max(200), facts: z.boolean().optional() })).handler(({ data, context }) => api.thingBriefs(data, context.actor));
export const thingListFn = createServerFn({ method: "GET" }).middleware([may("telemetry:read")]).validator(scoped({ entity: z.string(), q: z.string().max(200).optional(), page: z.number().int().min(0).max(100_000).optional(), failed: z.boolean().optional() })).handler(({ data, context }) => api.thingList(data, context.actor));
// The right it needs is the one its definition names: `act` checks it in this environment.
export const pressButtonFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ id: z.string(), env: z.string(), input: z.record(z.string(), z.unknown()) })).handler(({ data, context }) => api.pressButton(data, context.actor));
