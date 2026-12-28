import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { flowsLast } from "@server/api/flows-last.ts";
import { processBoard, processFile } from "@server/api/process-board.ts";
import { thingFile } from "@server/api/thing-file.ts";
import { isOfVisits, visitFile, visitFlows } from "@server/api/visits.ts";
import { may, scoped } from "./auth.ts";

const q = z.string().max(200).optional();

export const processBoardFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ q })).handler(async ({ data, context }) => { const [board, visits] = await Promise.all([processBoard(data, context.actor), visitFlows(data, context.actor)]); return { ...board, visits }; });
/** When something last began each of them, for those that are quiet. */
export const flowsLastFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string() })).handler(({ data, context }) => flowsLast(data, context.actor));
export const processFileFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ id: z.string(), q, over: z.boolean().optional() })).handler(async ({ data, context }) => (isOfVisits(data.id) ? { visits: await visitFile(data, context.actor) } : { things: await processFile(data, context.actor) }));
/** One thing, by the process it is in or by what the app calls it. */
export const thingFileFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), from: z.number(), to: z.number(), of: z.union([z.object({ process: z.string(), key: z.string() }), z.object({ entity: z.string(), id: z.string() })]) })).handler(({ data: { of, ...asked }, context }) => thingFile({ ...asked, ...of }, context.actor));
