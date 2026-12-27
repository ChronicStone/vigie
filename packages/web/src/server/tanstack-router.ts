import { inside, now, rootOf, round, stage } from "./request.ts";

type Loader = (...args: unknown[]) => unknown;
type Route = { id: string; fullPath: string; options?: { loader?: Loader | { handler?: Loader } } };
type Router = { load: (...args: unknown[]) => Promise<unknown>; routesById: Record<string, Route>; state: { matches: { routeId: string; fullPath: string }[] }; getMatchedRoutes?: (path: string) => [unknown, unknown, { fullPath: string } | undefined] };

/** The routes stay from one request to the next, and are followed once. */
const known = new WeakSet<Loader>();
function follow({ fullPath, options, id }: Route) {
  const loader = options?.loader;
  const real = typeof loader === "function" ? loader : loader?.handler;
  if (!options || !real || known.has(real)) return;
  const name = id === "__root__" ? "root" : fullPath;
  const followed: Loader = function (this: unknown, ...args) {
    const one = inside();
    return one ? stage(one, `load ${name}`, () => real.apply(this, args), (ms) => rootOf(one).loaders.push({ name, ms })) : real.apply(this, args);
  };
  known.add(followed);
  if (typeof loader === "function") options.loader = followed;
  else loader!.handler = followed;
}

type ServerFunction = (...args: unknown[]) => unknown;
/** A server function has an address made of figures. Its name is only said where it is built. */
export const serverFunction =
  (real: (meta: { id: string; name?: string }, run: ServerFunction) => unknown) =>
  (meta: { id: string; name?: string }, run: ServerFunction) => {
    const name = meta.name?.replace(/_createServerFn_handler$/, "") ?? "server function";
    return real(meta, function (this: unknown, ...args) {
      const one = inside();
      if (!one) return run.apply(this, args);
      const root = rootOf(one);
      if (!root.path.includes(meta.id)) return stage(one, name, () => run.apply(this, args));
      root.route = root.path.replace(meta.id, name);
      return run.apply(this, args);
    });
  };

export const router =
  (real: (...args: unknown[]) => Router) =>
  (...args: unknown[]) => {
    const made = real(...args);
    const one = inside();
    if (!one) return made;
    for (const route of Object.values(made.routesById)) follow(route);
    // What answers without a page, such as an API route, loads nothing.
    rootOf(one).find = () => made.getMatchedRoutes?.(one.path)[2]?.fullPath;
    const { load } = made;
    made.load = async function (...how) {
      const root = rootOf(one);
      const from = now();
      try {
        return await load.apply(this, how);
      } finally {
        const last = made.state.matches.at(-1);
        if (last && last.routeId !== "__root__") root.route = last.fullPath;
        root.facts["ssr.loadMs"] = round(now() - from);
        root.loaded = now();
      }
    };
    return made;
  };
