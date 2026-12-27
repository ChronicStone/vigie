/** Hono, on Node.js and on Bun: it says no route to who follows it, and answers what was thrown without a word. */
import { type Instrumentation } from "./beside.ts";
import { isOurs } from "./place.ts";
import { type Api } from "./servers.ts";

type Route = { path: string; method: string };
type Context = { req: object & { matchedRoutes?: Route[] }; res: Response; error?: Error };
type App = { use(does: (context: Context, next: () => Promise<void>) => Promise<void>): void };
type Hono = new (...given: unknown[]) => App;
type Exports = { Hono: Hono };

/** All that fits this address, in the order they were written. Hono 5 gives it under a symbol of its own alone. */
function routesOf({ req }: Context): Route[] {
  if (req.matchedRoutes) return req.matchedRoutes;
  const [symbol] = Object.getOwnPropertySymbols(Object.getPrototypeOf(req) as object);
  const [found = []] = (symbol && (req as Record<symbol, [[[unknown, Route]][]?]>)[symbol]) || [];
  return found.map(([[, route]]) => route);
}
/** The first that was written for a method, and not for all that passes: that is what answered. */
function routeOf(context: Context): string | undefined {
  const routes = routesOf(context);
  const isWide = ({ path }: Route) => path.endsWith("*");
  return (routes.find((route) => route.method !== "ALL" && !isWide(route)) ?? routes.find((route) => !isWide(route)) ?? routes.find(({ method }) => method !== "ALL"))?.path;
}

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
        if (context.error && context.res.status >= 500) span.recordException(context.error);
      });
      return app;
    },
  });

type Definition = { name: string; supportedVersions: string[]; files: never[]; patch(exports: Exports): Exports };
export type Base = new (name: string, version: string, config: object) => Instrumentation;

/** For Node.js: what OpenTelemetry does for the libraries that it knows. */
export function honoOnNode(base: Base, api: Api): Instrumentation {
  const patch = (exports: Exports) => {
    const hono = followed(exports.Hono, api);
    try {
      exports.Hono = hono;
      return exports;
    } catch {
      // Of `require`, which gives what cannot be written to.
      return { ...exports, Hono: hono };
    }
  };
  class Follows extends base {
    init(): Definition {
      return { name: "hono", supportedVersions: [">=4"], files: [], patch };
    }
  }
  return new Follows("@vigiejs/sdk/hono", "2.0.1", {});
}

type Builder = { module(name: string, does: () => Promise<{ exports: object; loader: "object" }>): void };
type Bun = { plugin(plugin: { name: string; setup(build: Builder): void }): void; resolveSync(name: string, from: string): string };
/** For Bun, which lets who comes first say what a module is. */
export function honoOnBun(api: Api) {
  const bun = (globalThis as { Bun?: Bun }).Bun;
  if (!bun) return;
  let path: string;
  try {
    path = bun.resolveSync("hono", process.cwd());
  } catch {
    return;
  }
  bun.plugin({
    name: "vigie:hono",
    setup: (build) =>
      build.module("hono", async () => {
        const exports = (await import(path)) as Exports;
        return { exports: { ...exports, Hono: followed(exports.Hono, api) }, loader: "object" };
      }),
  });
}
