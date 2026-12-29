import { z } from "@web/lib/search.ts";

/** What the address of a dashboard says. An id made of figures reads as a number, and is an id all the same: it is left as it is written. */
export const boardSearch = z.object({
  edit: z.literal(true).optional().catch(undefined),
  /** Selected when the builder opens. */
  chart: z.union([z.string(), z.number()]).optional().catch(undefined),
  /** The one that is looked at. */
  version: z.number().int().min(1).optional().catch(undefined),
});
export type BoardSearch = z.infer<typeof boardSearch>;
