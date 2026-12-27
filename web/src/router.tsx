import { createRouter } from "@tanstack/react-router";
import { rewrite } from "./shell/addresses.ts";
import { PageFailed } from "./shell/failed.tsx";
import { routeTree } from "./routeTree.gen";

/** What slides in a page: the page itself on a small screen, its columns and its lists on a wide one. */
const slides = () => document.querySelectorAll("#main, #main [data-scrolls], #main [data-piece=table]:not([data-fit])");
/** A page has fewer than this. */
const MOST = 12;

export function getRouter() {
  // Another page opens at its top, Back finds a page where it was left, and a step in the same page (a filter, a row, a period) moves nothing.
  // Left alone, the router gives a page the place of the one before it.
  let isAnother = false;
  const router = createRouter({ routeTree, rewrite, scrollRestoration: true, scrollToTopSelectors: Array.from({ length: MOST }, (_, nth) => () => (isAnother ? slides()[nth] : null)), defaultPreload: "intent", defaultPreloadDelay: 80, defaultErrorComponent: PageFailed });
  router.subscribe("onBeforeLoad", ({ pathChanged }) => { isAnother = pathChanged; });
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
