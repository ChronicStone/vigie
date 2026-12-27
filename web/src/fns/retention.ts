import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { editRetention } from "@server/api/retention.ts";
import { may } from "./auth.ts";

const days = z.number().int().optional();
export const editRetentionFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(z.object({ project: z.string(), traces: days, metrics: days, logs: days, summaries: days })).handler(({ data, context }) => editRetention(data, context.actor));
