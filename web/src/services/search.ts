import { z } from "@web/lib/search.ts";

/** Which figure of a provider is drawn, with its calls, and which list of them is open. */
export const providerSearch = z.object({ about: z.enum(["asked", "failed", "p95"]).optional().catch(undefined), show: z.enum(["kinds", "callers"]).optional().catch(undefined) });
export type ProviderSearch = z.infer<typeof providerSearch>;
