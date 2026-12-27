import { page } from "../page/here.ts";

type Change = { pathChanged: boolean; toLocation: { pathname: string } };
type Router = { state: { matches: { fullPath: string; routeId: string; params: Record<string, unknown> }[] }; subscribe(event: string, listener: (change: Change) => void): void };

/** For the routers of TanStack, whatever they draw with. */
export const create =
  (real: (...args: unknown[]) => Router) =>
  (...args: unknown[]) => {
    const router = real(...args);
    let at: string | undefined;
    router.subscribe("onBeforeNavigate", ({ toLocation }) => {
      if (at !== undefined && toLocation.pathname !== at) page()?.going();
    });
    const arrived = ({ toLocation: { pathname } }: Change) => {
      if (pathname === at) return;
      at = pathname;
      const last = router.state.matches.at(-1);
      page()?.arrived(last && last.routeId !== "__root__" ? last.fullPath : undefined, last?.params);
    };
    // The first is not said for a page that the server made.
    for (const event of ["onResolved", "onRendered"]) router.subscribe(event, arrived);
    return router;
  };
