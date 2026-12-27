import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { approvalsWaiting, decide } from "@server/state/approvals.ts";
import { may } from "./auth.ts";

/** Each one is only for the person whose agent asked: `approvals.ts` checks it. */
export const approvalsWaitingFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => approvalsWaiting(context.actor));
export const decideFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ id: z.string(), yes: z.boolean() })).handler(({ data, context }) => decide(data, context.actor));
