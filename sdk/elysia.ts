/** Elysia, on Bun and on Node.js: on Node.js it says no route to who follows it, and on both it answers what was thrown without a word. */
import { type Library } from "./modules.ts";
import { isOurs } from "./place.ts";
import { type Api } from "./servers.ts";

type Context = { request: Request; error?: unknown; set: { status?: number | string } };
type Hook = { fn: (context: Context) => void };
type Hooks = { transform?: Hook | Hook[]; error?: Hook | Hook[] };
type App = { router?: { history?: { path: string; hooks?: Hooks }[] }; compile(): unknown; fetch: unknown };
type Elysia = new (config?: object, ...rest: unknown[]) => App;

const before = (hook: Hook, there: Hook | Hook[] = []) => [hook, ...[there].flat()];
/** Of a route, once: an app is asked for its answers in more than one way. */
const heard = new WeakSet<object>();

/**
 * Listens on each route that is written, when the app begins to answer. A listener of the app is heard by the routes that
 * come after it, and one of ours that is there from the start would change which.
 */
function listen({ router }: App, { trace }: Api) {
  for (const { path, hooks } of router?.history ?? []) {
    if (!hooks || heard.has(hooks)) continue;
    heard.add(hooks);
    const route = path.replace(/(?<=.)\/$/, "");
    const named = ({ request: { method } }: Context) => {
      const span = isOurs() ? trace.getActiveSpan() : undefined;
      span?.updateName(`${method} ${route}`);
      span?.setAttribute("http.route", route);
      return span;
    };
    // What a listener returns is an answer to Elysia, so these return nothing.
    hooks.transform = before({ fn: (context) => void named(context) }, hooks.transform);
    hooks.error = before({
      fn: (context) => {
        const { error, set } = context;
        // What does not fit is refused before the first listener.
        const span = named(context);
        const status = Number((error as { status?: unknown } | undefined)?.status ?? set.status);
        // One that is thrown to say "not found" is an answer.
        if (error instanceof Error && !(status > 399 && status < 500)) span?.recordException(error);
      },
    }, hooks.error);
  }
}

/** The same class, whose apps say more. One that extends it is no different. */
export const followed = (elysia: Elysia, api: Api): Elysia =>
  new Proxy(elysia, {
    construct(target, [config, ...rest], as) {
      // An answer that is always the same would be given by Bun itself, and nobody would know that it was asked for.
      const app = Reflect.construct(target, [{ nativeStaticResponse: false, ...(config as object | undefined) }, ...rest], as) as App;
      const { compile } = app;
      app.compile = function (this: App) {
        listen(this, api);
        return compile.call(this);
      };
      // Asked for by who serves it alone, as in `export default app` or a test. Elysia makes it the first time, and keeps it.
      Object.defineProperty(app, "fetch", {
        configurable: true,
        get(this: App) {
          listen(app, api);
          delete (app as Partial<App>).fetch;
          return app.fetch;
        },
      });
      return app;
    },
  });

type Exports = { Elysia: Elysia; default: Elysia };
export const elysia: Library<Exports> = {
  name: "elysia",
  versions: ">=1.2",
  follow: ({ Elysia }, api) => {
    const ours = followed(Elysia, api);
    return { Elysia: ours, default: ours };
  },
};
