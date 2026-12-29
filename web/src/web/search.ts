import type { WebFigureName } from "@server/api/web-types.ts";
import { z } from "@web/lib/search.ts";

// Every page brings the addresses of all the others. So what an address of Web reads is here, and not beside what draws it: that brought the charts along.

/** The figures of a period, in the order of the page. */
export const FIGURES = ["visits", "views", "signedIn", "onePage", "time", "error"] as const satisfies readonly WebFigureName[];
/** What one page is about: how much, what failed, how long. The order of every page about one thing. */
export const ABOUT = ["views", "errors", "press", "paint", "shift"] as const;
export type About = (typeof ABOUT)[number];
/** What the two screens of visits are narrowed to: { country: "FR" }. The words are the same, so one opens the other. */
export const only = z.record(z.string(), z.string()).optional().catch(undefined);
