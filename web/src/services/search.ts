import { z } from "@web/lib/search.ts";
import { typed } from "@web/lib/words.ts";

/** Which list of its calls is open under a provider. `find`: which providers are in the list beside it. `about`: how 2.2 said the first. */
export const providerSearch = z.object({ show: z.enum(["latest", "failed", "kinds", "callers"]).optional().catch(undefined), find: typed, about: z.enum(["failed"]).optional().catch(undefined) })
  .transform(({ about, show, ...rest }) => ({ ...rest, about: undefined, show: show ?? about }));
export type ProviderSearch = Partial<z.infer<typeof providerSearch>>;

/** In 2.2 the list of releases said in its address which one is read. A marker still is: it has no page of its own. */
export const releaseIn = (at: string | undefined) => (at && !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(at) ? at : undefined);
