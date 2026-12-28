import { z } from "@web/lib/search.ts";
import { typed } from "@web/lib/words.ts";

/** Which list of its calls is open under a provider. `find`: which providers are in the list beside it. */
export const providerSearch = z.object({ show: z.enum(["latest", "failed", "kinds", "callers"]).optional().catch(undefined), find: typed });
export type ProviderSearch = z.infer<typeof providerSearch>;
