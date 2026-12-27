import { page } from "../page/here.ts";

export type Route = { path: string; params: Record<string, unknown>; matched: { path: string }[]; meta?: { vigie?: unknown } };
type Router = { options?: { history?: { base?: string } }; resolve?(path: string): Route; beforeEach(guard: (to: Route, from: Route) => void): void; afterEach(after: (to: Route, from: Route, failure?: unknown) => void): void };

/** `/orders/:id()` is `/orders/:id`: Nuxt writes the empty rule. */
export const patternOf = ({ matched }: Route) => matched.at(-1)?.path.replaceAll("()", "");

export const create =
  (real: (...args: unknown[]) => Router) =>
  (...args: unknown[]) => {
    const router = real(...args);
    // A filter in the address is no other page.
    const moves = (to: Route, from: Route) => !from.matched.length || to.path !== from.path;
    const { base = "" } = router.options?.history ?? {};
    // Asked for the links of a public site. Behind a `#` the address of a link says no page.
    if (!base.includes("#")) page()?.finds((path) => (`${path}/`.startsWith(`${base}/`) ? patternOf(router.resolve!(path.slice(base.length) || "/")) : undefined));
    router.beforeEach((to, from) => {
      // `definePageMeta({ vigie: false })` of Nuxt, and `meta` of a route.
      if (moves(to, from)) page()?.going(to.params, to.meta?.vigie === false);
    });
    router.afterEach((to, from, failure) => {
      if (failure) page()?.stayed();
      else if (moves(to, from)) page()?.arrived(patternOf(to), to.params, to.path);
    });
    return router;
  };
