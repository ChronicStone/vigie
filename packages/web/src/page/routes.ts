/** Next writes `[[...rest]]`, `[...rest]` and `[id]`, and SvelteKit also `[[lang]]` and `[id=number]`. The first that fits is it. */
export function patternIn(routes: readonly string[]) {
  const rules = routes.map((route) => ({
    route,
    rule: new RegExp(`^${route.replace(/\/\[{1,2}\.{3}.+?\]{1,2}/g, "(?:/.*)?").replace(/\/\[\[.+?\]\]/g, "(?:/[^/]+)?").replace(/\[.+?\]/g, "[^/]+")}/?$`),
  }));
  return (path: string) => rules.find(({ rule }) => rule.test(path))?.route;
}
