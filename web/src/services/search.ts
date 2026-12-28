import { z } from "@web/lib/search.ts";
import { typed } from "@web/lib/words.ts";

/** Which figure of a provider is drawn, with its calls, and which list of them is open. `only`, `find`: which providers are in the list beside it. */
export const providerSearch = z.object({ about: z.enum(["asked", "failed", "p95"]).optional().catch(undefined), show: z.enum(["kinds", "callers"]).optional().catch(undefined), only: z.enum(["failing"]).optional().catch(undefined), find: typed });
export type ProviderSearch = z.infer<typeof providerSearch>;
