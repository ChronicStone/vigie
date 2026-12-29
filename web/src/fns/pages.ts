import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { onePage, pageList, pageSeen } from "@server/api/pages.ts";
import { may, scoped } from "./auth.ts";

export const pageListFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({})).handler(({ data }) => pageList(data));
export const onePageFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ service: z.string(), page: z.string() })).handler(({ data }) => onePage(data));
export const pageSeenFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ service: z.string(), page: z.string() })).handler(({ data }) => pageSeen(data));
