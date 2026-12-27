import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { eventCompare, eventFigures, eventGroups, eventKinds, eventRows, eventSides, eventStory, eventStrip, eventTable, keepEventColumns } from "@server/api/events.ts";
import { may, scoped } from "./auth.ts";

/** What was typed and ticked, as for the lines: see `logFilter`. */
const asked = { q: z.string().optional(), level: z.string().optional(), pattern: z.string().optional() };
const field = z.string().min(1).max(200);

export const eventKindsFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped(asked)).handler(({ data }) => eventKinds(data));
export const eventTableFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped(asked)).handler(({ data }) => eventTable(data));
export const eventFiguresFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ ...asked, rail: z.array(field).max(12), main: field.nullable() })).handler(({ data }) => eventFigures(data));
export const eventRowsFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ ...asked, title: field.nullish(), columns: z.array(field).max(20), main: field.nullish(), spent: z.array(field).max(20).optional(), before: z.number().optional(), limit: z.number().optional() })).handler(({ data }) => eventRows(data));
export const eventStripFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped(asked)).handler(({ data }) => eventStrip(data));
export const eventSidesFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped(asked)).handler(({ data }) => eventSides(data));
export const eventGroupsFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ ...asked, by: z.array(field).min(1).max(2) })).handler(({ data }) => eventGroups(data));
export const eventCompareFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ ...asked, against: z.object({ q: z.string().optional(), from: z.number().optional(), to: z.number().optional() }).optional() })).handler(({ data }) => eventCompare(data));
export const eventStoryFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id: z.string() })).handler(({ data }) => eventStory(data.id));
export const keepEventColumnsFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ kind: z.string(), columns: z.array(field).max(20) })).handler(({ data, context }) => keepEventColumns(data, context.actor));
