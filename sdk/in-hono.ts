/**
 * What Hono knows of a request and nobody around it does: which route answered, and what was thrown in it.
 *
 * ```ts
 * app.use(vigieHono());
 * ```
 *
 * For `vigie.worker`. On Node.js and Bun, `@vigiejs/sdk/register` follows Hono by itself.
 */
import { type Context, routeOf } from "./hono.ts";
import { quietly } from "./quietly.ts";
import { answers, openLog } from "./recorder.ts";

/** Before the routes, as every middleware that is for all of them. */
export const vigieHono = () => async (context: Context, next: () => Promise<void>): Promise<void> => {
  await next();
  quietly(() => {
    const log = openLog();
    // One that is thrown to say "not found" is an answer.
    if (log) answers.set(log, { route: routeOf(context), ...(context.res.status >= 500 && { error: context.error }) });
  });
};
