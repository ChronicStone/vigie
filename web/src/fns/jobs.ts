import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { queueFile } from "@server/api/queue-file.ts";
import { queueBoard } from "@server/api/queues.ts";
import { queuesLast } from "@server/api/queues-last.ts";
import { runFile } from "@server/api/run-file.ts";
import { runList, runTotals } from "@server/api/runs.ts";
import { scheduleBoard, scheduleFile } from "@server/api/schedules.ts";
import { workerBoard, workerDay, workerFile } from "@server/api/workers.ts";
import { may, scoped, scopeIn } from "./auth.ts";

const state = z.enum(["waiting", "running", "failed", "refused", "done"]);

export const queueBoardFn = createServerFn().middleware([may("telemetry:read")]).validator(scopeIn).handler(({ data }) => queueBoard(data));
export const queuesLastFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string() })).handler(({ data }) => queuesLast(data));
export const queueFileFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ kind: z.string() })).handler(({ data }) => queueFile(data));
export const runTotalsFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ kind: z.string().optional() })).handler(({ data }) => runTotals(data));
export const runListFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ state, kind: z.string().optional(), q: z.string().optional(), cause: z.string().optional(), order: z.enum(["newest", "slowest"]).optional() })).handler(({ data }) => runList(data));
export const runFileFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), id: z.string(), to: z.number(), at: z.string().optional() })).handler(({ data, context }) => runFile(data, context.actor));
export const workerBoardFn = createServerFn().middleware([may("telemetry:read")]).validator(scopeIn).handler(({ data }) => workerBoard(data));
export const workerDayFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), to: z.number(), day: z.number() })).handler(({ data }) => workerDay(data));
export const workerFileFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ name: z.string() })).handler(({ data }) => workerFile(data));
export const scheduleBoardFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), to: z.number(), day: z.number() })).handler(({ data }) => scheduleBoard(data));
export const scheduleFileFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), to: z.number(), id: z.string() })).handler(({ data }) => scheduleFile(data));
