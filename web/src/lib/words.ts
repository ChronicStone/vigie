import { z } from "@web/lib/search.ts";

/** What was typed in a field, kept in the address. An order number typed there by hand comes as a number. */
export const typed = z.union([z.string(), z.number().transform(String)]).optional().catch(undefined);
