/** Hono, on Node.js and on Bun: it says no route to who follows it, and answers what was thrown without a word. */
import { type Library } from "./modules.ts";
import { notes } from "./notes.ts";
import { isOurs } from "./place.ts";
import { type Api } from "./servers.ts";

type Route = { path: string; method: string };
export type Context = { req: object & { matchedRoutes?: Route[] | undefined }; res: { status: number }; error?: Error | undefined };
type App = { use(does: (context: Context, next: () => Promise<void>) => Promise<void>): void };
type Hono = new (...given: unknown[]) => App;

/** All that fits this address, in the order they were written. Hono 5 gives it under a symbol of its own alone. */
function routesOf({ req }: Context): Route[] {
  if (req.matchedRoutes) return req.matchedRoutes;
  const [symbol] = Object.getOwnPropertySymbols(Object.getPrototypeOf(req) as object);
  const [found = []] = (symbol && (req as Record<symbol, [[[unknown, Route]][]?]>)[symbol]) || [];
  return found.map(([[, route]]) => route);
}
/** The first that was written for a method, and not for all that passes: that is what answered. */
export function routeOf(context: Context): string | undefined {
  const routes = routesOf(context);
  const isWide = ({ path }: Route) => path.endsWith("*");
  return (routes.find((route) => route.method !== "ALL" && !isWide(route)) ?? routes.find((route) => !isWide(route)) ?? routes.find(({ method }) => method !== "ALL"))?.path;
}

/** What each request said that it threw: an app inside another passes it to the one around it, and both see it. */
const told = notes<object, unknown>("told", { isCopied: true });

/** The same class, whose apps say more. One that extends it is no different. */
export const followed = (hono: Hono, { trace }: Api): Hono =>
  new Proxy(hono, {
    construct(target, given, as) {
      const app = Reflect.construct(target, given, as) as App;
      app.use(async (context, next) => {
        const span = isOurs() ? trace.getActiveSpan() : undefined;
        await next();
        if (!span) return;
        const [route, { method }] = [routeOf(context), context.req as { method: string }];
        if (route) {
          span.updateName(`${method} ${route}`);
          span.setAttribute("http.route", route);
        }
        // One that is thrown to say "not found" is an answer.
        if (!context.error || context.res.status < 500 || told.get(span) === context.error) return;
        told.set(span, context.error);
        span.recordException(context.error);
      });
      return app;
    },
  });

export const hono: Library<{ Hono: Hono }> = { name: "hono", versions: ">=4", follow: ({ Hono }, api) => ({ Hono: followed(Hono, api) }) };
