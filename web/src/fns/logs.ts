import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logBlanks, logFacets, logPatterns, logVolume } from "@server/api/log-page.ts";
import { logRows, MOST_CELLS } from "@server/api/logs.ts";
import { may, scoped } from "./auth.ts";

/** What the logs page filters on: see `logFilter`. */
const asked = { q: z.string().optional(), level: z.string().optional(), pattern: z.string().optional() };

export const logLinesFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ ...asked, before: z.number().optional(), limit: z.number().optional(), cells: z.array(z.string().min(1).max(200)).max(MOST_CELLS).optional() })).handler(({ data }) => logRows(data));
export const logVolumeFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped(asked)).handler(({ data }) => logVolume(data));
export const logFacetsFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped(asked)).handler(({ data }) => logFacets(data));
export const logPatternsFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped(asked)).handler(({ data }) => logPatterns(data));
/** What was behind each blank of one shape. */
export const logBlanksFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ ...asked, pattern: z.string() })).handler(({ data }) => logBlanks(data));
