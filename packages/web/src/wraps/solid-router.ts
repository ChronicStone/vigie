import { page } from "../page/here.ts";
import { withProp } from "./solid.ts";

type Props = { root?: (props: { children: unknown }) => unknown } & Record<string, unknown>;
type Match = { path: string; params: Record<string, string>; route: { pattern: string; originalPath: string } };
type Real = { Router: (props: Props) => unknown; useCurrentMatches(): () => Match[]; useLocation(): { pathname: string }; useBeforeLeave(listener: (leave: { to: string | number; defaultPrevented: boolean }) => void): void };
type Solid = { createEffect(run: () => void): void };

/** What draws around each page is where the router can be asked. Both sides have it, or the page would differ. */
export const router = ({ Router, useCurrentMatches, useLocation, useBeforeLeave }: Real, { createEffect }: Solid) => (props: Props) => {
  const root = (inside: { children: unknown }) => {
    const [matches, location] = [useCurrentMatches(), useLocation()];
    let at: string | undefined;
    useBeforeLeave(({ defaultPrevented }) => {
      if (!defaultPrevented) page()?.going();
    });
    createEffect(() => {
      const { pathname } = location;
      const last = matches().at(-1);
      if (pathname === at) return;
      at = pathname;
      page()?.arrived(last && (last.route.pattern || "/"), last?.params);
    });
    return props.root ? props.root(inside) : inside.children;
  };
  return Router(withProp(props, "root", root));
};
