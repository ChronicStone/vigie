import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { customerCalls, customerFile, customerStory } from "@server/api/customer.ts";
import { customerList } from "@server/api/customers.ts";
import { may, scoped } from "./auth.ts";

const one = { of: z.enum(["accounts", "people"]), id: z.string().min(1).max(200) };

export const customerListFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ q: z.string().max(200).optional(), only: z.enum(["trouble", "here"]).optional(), plan: z.string().max(80).optional() })).handler(({ data }) => customerList(data));
export const customerFileFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped(one)).handler(({ data }) => customerFile(data));
export const customerStoryFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ ...one, only: z.enum(["trouble"]).optional(), most: z.number().int().min(1).max(2000).optional() })).handler(({ data }) => customerStory(data));
export const customerCallsFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ ...one, which: z.enum(["writes", "reads", "refused"]) })).handler(({ data }) => customerCalls(data));
