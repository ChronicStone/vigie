import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { releaseList, releasePage } from "@server/api/releases.ts";
import { may } from "./auth.ts";

export const releaseListFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), services: z.string().optional() })).handler(({ data, context }) => releaseList(data, context.actor));
export const releasePageFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), version: z.string() })).handler(({ data }) => releasePage(data));
