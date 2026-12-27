import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";
import { z } from "zod";
import { type Permission } from "@server/access/permissions.ts";
// By its place, not as the runtime: the check of what is asked is code of the browser too.
import { wholeMinutes } from "../../../server/lib/period.ts";

/**
 * Server functions are API endpoints: every one states the right it needs, and this is the only way to get an actor.
 * What it reads is limited to the project and environments of whoever asks. What it changes is checked again on the row.
 */
export const may = (permission: Permission) =>
  createMiddleware({ type: "function" }).server(async ({ next, data }) => {
    // Loaded with the first call: the build renders the page shell with this file, and must not open anyone's database.
    const { runFor } = await import("@server/api/server-functions.ts");
    return runFor(getRequest(), permission, (data as { env?: unknown } | undefined)?.env, (actor) => next({ context: { actor } }));
  });

type Moment = { from: number; to: number };
const scope = z.object({ env: z.string(), from: z.number(), to: z.number(), services: z.string().optional() });
export const scopeIn = scope.transform((asked) => wholeMinutes(asked));
export const scoped = <T extends z.ZodRawShape>(shape: T) => {
  const whole = scope.extend(shape);
  type Asked = z.output<typeof whole>;
  return whole.transform((asked): Asked => wholeMinutes(asked as Asked & Moment));
};
