import { page } from "../page/here.ts";
import { odd } from "../page/odd.ts";

type Match = { params: Record<string, string>; pathnameBase?: string; route: { path?: string; index?: boolean } };
type State = { location: { pathname: string }; navigation: { state: string; location?: { pathname: string } }; initialized: boolean; matches: Match[] };
type Router = { state: State; subscribe(listener: (state: State) => void): void };

/** `/shop` and `:slug` are `/shop/:slug`. */
const patternOf = (matches: Match[]) => {
  const path = matches.flatMap(({ route }) => route.path?.split("/") ?? []).filter(Boolean).join("/");
  return matches.some(({ route }) => route.path || route.index) ? `/${path}` : undefined;
};

export const create =
  (real: (...args: unknown[]) => Router) =>
  (...args: unknown[]) => {
    const router = real(...args);
    let at: string | undefined;
    const look = ({ location, navigation, initialized, matches }: State) => {
      if (navigation.location && navigation.location.pathname !== at) page()?.going();
      if (navigation.state !== "idle" || !initialized || location.pathname === at) return;
      at = location.pathname;
      page()?.arrived(patternOf(matches), matches.at(-1)?.params);
    };
    router.subscribe(look);
    look(router.state);
    return router;
  };

type Props = { children?: unknown; location?: string | { pathname: string } };
type Real = { Routes: (props: Props) => unknown; useLocation(): { pathname: string }; matchRoutes(routes: unknown, location: unknown, base?: string): Match[] | null; createRoutesFromElements(children: unknown): unknown; useResolvedPath(to: string): { pathname: string } };
/** `<Routes>` inside `<Routes>` each know a part of the address. The longest that was seen for it is the route. */
let seen: { path: string; parts: Map<string, Match[]>; waits?: boolean } = { path: "", parts: new Map() };

/** `<Routes>` without a router object: which one it chose is worked out as it does itself. */
export const routes = (real: Real) =>
  function Routes(props: Props) {
    const here = real.useLocation();
    const base = real.useResolvedPath("").pathname;
    const place = props.location ?? here;
    try {
      const path = typeof place === "string" ? place : place.pathname;
      const matches = real.matchRoutes(real.createRoutesFromElements(props.children), place, base) ?? [];
      if (seen.path !== path) seen = { path, parts: new Map() };
      const one = seen;
      one.parts.set(base, matches);
      if (!one.waits) {
        one.waits = true;
        setTimeout(() => {
          one.waits = false;
          if (one !== seen) return;
          const all = [...one.parts].toSorted(([a], [b]) => a.length - b.length).flatMap(([, matches], index, { length }) => (index < length - 1 ? matches.map((match) => ({ ...match, route: { ...match.route, path: match.route.path?.replace(/\/?\*$/, "") } })) : matches));
          tell(path, patternOf(all), all.at(-1)?.params);
        });
      }
    } catch (error) {
      odd(error);
    }
    return real.Routes(props);
  };
let told: string | undefined;
function tell(path: string, pattern: string | undefined, params: Record<string, string> | undefined) {
  if (told === path) return;
  told = path;
  page()?.arrived(pattern, params);
}
