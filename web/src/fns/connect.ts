import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { arrivals, whereToSend } from "@server/api/connect.ts";
import { may } from "./auth.ts";

export const whereToSendFn = createServerFn().middleware([may("telemetry:read")]).handler(() => whereToSend());
export const arrivalsFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ since: z.number(), service: z.string().optional(), environment: z.string().optional() })).handler(({ data, context }) => arrivals(data, context.actor));
