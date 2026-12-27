import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { providerBoard, providerPage } from "@server/api/providers.ts";
import { may, scoped } from "./auth.ts";

export const providerBoardFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({})).handler(({ data }) => providerBoard(data));
export const providerPageFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ host: z.string(), calls: z.enum(["failed", "slow", "latest"]).optional() })).handler(({ data }) => providerPage(data));
