import { page } from "../page/here.ts";

type Route = { path: string; params: Record<string, unknown>; matched: { path: string }[] };
type Router = { beforeEach(guard: (to: Route, from: Route) => void): void; afterEach(after: (to: Route, from: Route, failure?: unknown) => void): void };

/** `/orders/:id()` is `/orders/:id`: Nuxt writes the empty rule. */
const patternOf = ({ matched }: Route) => matched.at(-1)?.path.replaceAll("()", "");

export const create =
  (real: (...args: unknown[]) => Router) =>
  (...args: unknown[]) => {
    const router = real(...args);
    // A filter in the address is no other page.
    const moves = (to: Route, from: Route) => !from.matched.length || to.path !== from.path;
    router.beforeEach((to, from) => {
      if (moves(to, from)) page()?.going(to.params);
    });
    router.afterEach((to, from, failure) => {
      if (failure) page()?.stayed();
      else if (moves(to, from)) page()?.arrived(patternOf(to), to.params);
    });
    return router;
  };
