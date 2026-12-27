import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { methodPage, serviceBoard, serviceCode, servicePage } from "@server/api/services.ts";
import { may, scoped } from "./auth.ts";

export const serviceBoardFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({})).handler(({ data }) => serviceBoard(data));
export const servicePageFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ name: z.string() })).handler(({ data }) => servicePage(data));
export const serviceCodeFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ name: z.string() })).handler(({ data }) => serviceCode(data));
export const methodPageFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ name: z.string(), method: z.string() })).handler(({ data }) => methodPage(data));
