import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { actionsHere, appTasksUrl, taskAction } from "@server/api/tasks.ts";
import { pressesHere } from "@server/api/press.ts";
import { bulkDryRun, bulkOne, bulkRun } from "@server/api/bulk.ts";
import { customPage, eventsBlock } from "@server/api/dashboards.ts";
import { may, scoped } from "./auth.ts";

const runFilter = { state: z.enum(["waiting", "running", "failed"]).optional(), kind: z.string().optional(), q: z.string().optional(), cause: z.string().optional() };
const action = z.enum(["requeue", "cancel", "run-now", "ignore"]);

export const taskActionFn = createServerFn({ method: "POST" }).middleware([may("tasks:act")]).validator(z.object({ id: z.string(), env: z.string(), action, reason: z.string().optional(), again: z.boolean().optional(), sure: z.boolean().optional() })).handler(({ data, context }) => taskAction(data, context.actor));
export const bulkOneFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id: z.string() })).handler(({ data }) => {
  const { state, eligible, done, failed, skipped, note } = bulkOne(data.id);
  return { state, all: eligible.length, done, failed, skipped, note };
});
export const bulkDryRunFn = createServerFn({ method: "POST" }).middleware([may("tasks:act")]).validator(scoped({ action, ids: z.array(z.string()).max(5000).optional(), filter: z.object(runFilter).optional() })).handler(({ data, context }) => bulkDryRun(data, context.actor));
export const bulkRunFn = createServerFn({ method: "POST" }).middleware([may("tasks:act")]).validator(z.object({ id: z.string(), reason: z.string() })).handler(({ data, context }) => bulkRun(data, context.actor));

export const customPageFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ id: z.string() })).handler(({ data }) => customPage(data));
export const eventsBlockFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ match: z.record(z.string(), z.union([z.string(), z.number(), z.object({ gt: z.number() })])), limit: z.number().optional() })).handler(({ data }) => eventsBlock(data));
export const taskActionsInfoFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string() })).handler(({ data, context }) => ({ ...actionsHere(context.actor), presses: pressesHere(context.actor, data.env), appTasksUrl: appTasksUrl() }));
