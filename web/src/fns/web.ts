import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { oneVisit, visitList, webOverview } from "@server/api/web.ts";
import { may, scoped } from "./auth.ts";

const said = z.string().max(500).optional();
/** The facts of a visit that a page can be narrowed to, as its address says them. */
const only = z.object({ from: said, campaign: said, country: said, device: said, browser: said, system: said, language: said, release: said, page: said }).optional();
const flow = z.string().max(200).optional();
const which = z.enum(["error", "done", "here"]).optional();

export const webOverviewFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ only, flow })).handler(({ data, context }) => webOverview(data, context.actor));
export const visitListFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ only, flow, which, q: said, after: z.string().max(400).optional() })).handler(({ data, context }) => visitList(data, context.actor));
export const oneVisitFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ flow, id: z.string().max(400) })).handler(({ data, context }) => oneVisit(data, context.actor));
