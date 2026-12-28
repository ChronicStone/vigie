import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { traceBrief } from "@server/api/trace-brief.ts";
import { traceApart, traceField, traceLines, traceNear } from "@server/api/trace-list.ts";
import { sourceOf, tracePage } from "@server/api/trace-page.ts";
import { may, scoped } from "./auth.ts";

export const tracePageFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id: z.string(), env: z.string() })).handler(({ data }) => tracePage(data));
export const traceBriefFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id: z.string() })).handler(({ data }) => traceBrief(data));
export const stepSourceFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id: z.string(), env: z.string(), step: z.string() })).handler(({ data }) => sourceOf(data));

const asked = { q: z.string().optional(), failed: z.boolean().optional(), is: z.enum(["request", "job"]).optional() };
const box = z.object({ from: z.number(), to: z.number(), least: z.number(), most: z.number() });
export const traceFieldFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped(asked)).handler(({ data }) => traceField(data));
export const traceLinesFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ ...asked, box: box.optional(), slowest: z.boolean().optional(), offset: z.number().optional(), limit: z.number().optional() })).handler(({ data }) => traceLines(data));
export const traceNearFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ ...asked, box })).handler(({ data }) => traceNear(data));
export const traceApartFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ ...asked, box })).handler(({ data }) => traceApart(data));
