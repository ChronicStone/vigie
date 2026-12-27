import { page } from "./here.ts";
import { type PageOptions } from "./options.ts";
import { start, type Written } from "./start.ts";

/** Of a framework whose routes are folders, and whose router cannot be asked: the build reads the folders. */
export type Named = PageOptions & { routes?: string[] };

/** Next writes `[[...rest]]`, `[...rest]` and `[id]`, and SvelteKit also `[[lang]]` and `[id=number]`. The first that fits is it. */
export function patternIn(routes: readonly string[]) {
  const rules = routes.map((route) => ({
    route,
    rule: new RegExp(`^${route.replace(/\/\[{1,2}\.{3}.+?\]{1,2}/g, "(?:/.*)?").replace(/\/\[\[.+?\]\]/g, "(?:/[^/]+)?").replace(/\[.+?\]/g, "[^/]+")}/?$`),
  }));
  return (path: string) => rules.find(({ rule }) => rule.test(path))?.route;
}

export function startNamed({ routes = [], ...options }: Named, written?: Written) {
  if (!options.url) return;
  start(options, written);
  const patternOf = patternIn(routes);
  page()?.finds(patternOf);
  let path = location.pathname;
  page()?.arrived(patternOf(path));
  const look = () => {
    if (location.pathname === path) return;
    path = location.pathname;
    page()?.arrived(patternOf(path));
  };
  for (const name of ["pushState", "replaceState"] as const) {
    const real = history[name];
    history[name] = function (...args) {
      real.apply(this, args);
      look();
    };
  }
  addEventListener("popstate", look);
}
