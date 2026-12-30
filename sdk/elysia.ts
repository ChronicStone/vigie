/** Elysia, on Bun and on Node.js: it says no route to who follows it, and answers what was thrown without a word. An answer that is
 * always the same is given by Bun itself, and stays so: nobody hears of it. */
import { type Library } from "./modules.ts";
import { notes } from "./notes.ts";
import { isOurs } from "./place.ts";
import { type Api } from "./servers.ts";

type Context = { request: Request; error?: unknown; set: { status?: number | string } };
type Hook = { fn: (context: Context) => void };
type Hooks = { transform?: Hook | Hook[]; error?: Hook | Hook[] };
type Route = { path: string; hooks?: Hooks };
type Router = { history: Route[] };
type App = { router?: Router; add?(...route: unknown[]): unknown };
type Elysia = new (config?: object, ...rest: unknown[]) => App;

const ours = new WeakSet<object>();
/** First of all that listens. An app that joins another brings what it hears along, ours too, under the route that it had there. */
function before(fn: Hook["fn"], there: Hook | Hook[] = []): Hook[] {
  ours.add(fn);
  return [{ fn }, ...[there].flat().filter((hook) => !ours.has(hook.fn))];
}
/** Of a route, once. */
const heard = new WeakSet<Route>();
/** What each request was named, and by which app: one may be mounted in another. */
const named = notes<object, { by: Router; route: string }>("named", { isCopied: true });

/** Listens on a route that was just written. One that is there for all of them would be heard by some alone: which, is for the order they are written in. */
function listen({ path, hooks }: Route, router: Router, { trace }: Api) {
  if (!hooks) return;
  const name = (method: string) => {
    const span = isOurs() ? trace.getActiveSpan() : undefined;
    if (!span) return undefined;
    const around = named.get(span);
    if (around?.by === router) return span;
    const route = `${around?.route.endsWith("/*") ? around.route.slice(0, -2) : ""}${path}`.replace(/(?<=.)\/$/, "");
    named.set(span, { by: router, route });
    span.updateName(`${method} ${route}`);
    span.setAttribute("http.route", route);
    return span;
  };
  // Elysia reads the words of a listener to know what to make ready for it. Each takes by name what it needs and gives none of
  // it away whole, or Elysia would read the body before the app does. What one returns is an answer, so these return nothing.
  hooks.transform = before(({ request }) => void name(request.method), hooks.transform);
  hooks.error = before(({ request, error, set }) => {
    // What does not fit is refused before the first listener.
    const span = name(request.method);
    const status = Number((error as { status?: unknown } | undefined)?.status ?? set.status);
    // One that is thrown to say "not found" is an answer.
    if (error instanceof Error && !(status > 399 && status < 500)) span?.recordException(error);
  }, hooks.error);
}

/** The same class, whose apps say more. One that extends it is no different. */
export const followed = (elysia: Elysia, api: Api): Elysia =>
  new Proxy(elysia, {
    construct(target, [config, ...rest], as) {
      // A route is put together when it is first asked for, and not before anyone could listen on it.
      const app = Reflect.construct(target, [config && { ...config, precompile: false }, ...rest], as) as App;
      const { add, router } = app;
      // One of a kind that is not known here is left as it is.
      if (!add || !router?.history) return app;
      app.add = function (this: App, ...route) {
        const added = add.apply(this, route);
        const { history } = router;
        // The last one, or one that was there and is written again.
        const last = history.at(-1);
        for (const one of last && !heard.has(last) ? [last] : history) {
          if (heard.has(one)) continue;
          heard.add(one);
          listen(one, router, api);
        }
        return added;
      };
      return app;
    },
  });

type Exports = { Elysia: Elysia; default: Elysia };
export const elysia: Library<Exports> = {
  name: "elysia",
  versions: ">=1.2",
  follow: ({ Elysia }, api) => {
    const more = followed(Elysia, api);
    return { Elysia: more, default: more };
  },
};
