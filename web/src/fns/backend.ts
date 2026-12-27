import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { hostPressure } from "@server/api/backend.ts";
import { may } from "./auth.ts";

export const hostPressureFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), at: z.number(), service: z.string() })).handler(({ data }) => hostPressure(data));
