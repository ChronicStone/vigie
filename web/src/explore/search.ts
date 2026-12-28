import { z } from "@web/lib/search.ts";
import { askInAddress } from "../question/address.ts";

/** What Explore draws, held by its address. */
export const exploreSearch = z
  .object({
    /** The question itself: the same JSON as the one of a chart and of an alert. */
    ask: askInAddress.optional().catch(undefined),
    /** Or as links say it, and what was kept before the catalog: {"route":"GET /cart"} for `only`. */
    show: z.string().optional().catch(undefined),
    only: z.record(z.string(), z.string()).optional().catch(undefined),
    by: z.string().optional().catch(undefined),
    vs: z.enum(["day", "week"]).optional().catch(undefined),
    top: z.number().int().min(1).max(50).optional().catch(undefined),
    /** How the answer is drawn. In steps, unless it says otherwise. */
    as: z.enum(["bars", "table"]).optional().catch(undefined),
    /** Lines taken off the chart. */
    off: z.array(z.string()).optional().catch(undefined),
    /** Written by hand, on the page of SQL. */
    sql: z.string().optional().catch(undefined),
    /** It came to be put on a dashboard: which one is asked as soon as it is drawn. */
    save: z.boolean().optional().catch(undefined),
    /** From links of V1: a metric by its name. */
    name: z.string().optional().catch(undefined),
  })
  .transform(({ name, show, ...rest }) => ({ ...rest, show: show ?? (name ? `metric:${name}` : undefined) }));
export type ExploreSearch = z.output<typeof exploreSearch>;
/** All that says what is asked. What another question leaves behind is let go. */
export type Asking = Partial<ExploreSearch>;
export const NOTHING = { ask: undefined, show: undefined, only: undefined, by: undefined, vs: undefined, top: undefined, off: undefined, sql: undefined, save: undefined } satisfies Asking;
