import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { lastOf, type Part } from "@server/api/last.ts";
import { may, scoped } from "./auth.ts";

/** Written here: a value of the server read outside a handler would load the server, and its database, with the page shell. */
const PARTS = ["event", "work", "trace", "query", "run", "request", "call", "customer", "thing", "flow", "view"] as const satisfies Part[];
export const lastOfFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ part: z.enum(PARTS), entity: z.string().optional() })).handler(({ data: { env, part, entity }, context }) => lastOf({ env, part, entity, by: context.actor }));
