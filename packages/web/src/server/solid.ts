import { serving } from "./fetch.ts";
import { inside, now, rootOf, round, stage } from "./request.ts";

type Asked = (...args: unknown[]) => unknown;
type Matched = { path: string; pattern?: string }[];
type Event = { router?: { matches?: Matched } };
type App = { fetch: (request: Request, ...rest: unknown[]) => Response | Promise<Response> };

const routeOf = (matches: Matched = []) => (matches.length ? matches.at(-1)!.pattern || "/" : undefined);
/** The names of the server functions that have one. */
const functions = new Map<string, string>();
export const reference =
  <Out>(real: (id: string, run: Asked) => Out) =>
  (id: string, run: Asked) => {
    functions.set(id, run.name);
    return real(id, run);
  };

/** A route of its API, as its file is called: a folder in brackets is of no address. A page says its own once it is rendered. */
(globalThis as Record<symbol, unknown>)[Symbol.for("vigie.solid")] = ({ path }: { path: string }) => {
  const one = inside();
  if (one) rootOf(one).find = () => path.replace(/\([^)/]+\)/g, "").replace(/\/+/g, "/");
};

/** SolidStart says nothing of what it does. What it renders is asked for the route it chose. */
export const handler =
  (real: (render: (event: Event) => unknown, ...rest: unknown[]) => App) =>
  (render: (event: Event) => unknown, ...rest: unknown[]) => {
    const app = real((event) => {
      const one = inside();
      if (one) {
        const root = rootOf(one);
        root.loaded = now();
        root.find = () => routeOf(event.router?.matches);
      }
      return render(event);
    }, ...rest);
    const answer = app.fetch.bind(app);
    app.fetch = serving((request, ...more) => {
      const one = inside();
      // Every server function has the same address, and says which one it is beside it.
      const id = one?.path.endsWith("/_server") && (request.headers.get("x-server-id") ?? new URL(request.url).searchParams.get("id"));
      if (one && id) one.route = `${one.path}/${functions.get(id) || id.replace(/#.*$/, "")}`;
      return answer(request, ...more);
    });
    return app;
  };

/** `query(read, "products")` has a name that someone chose. */
export const query =
  <Out>(real: (run: Asked, name: string) => Out) =>
  (run: Asked, name: string) =>
    real(function (this: unknown, ...args) {
      const one = inside();
      return one ? stage(one, `load ${name}`, () => run.apply(this, args), (ms) => rootOf(one).loaders.push({ name, ms: round(ms) })) : run.apply(this, args);
    }, name);
