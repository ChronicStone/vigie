import type { HomeList } from "@server/api/home.ts";

/** What the address of Home may choose. Apart from what draws it: an address is read before its page is there. */
export const SHOWN = ["events", "requests", "failed", "took", "jobs", "own", "customers"] as const;
export type Shown = (typeof SHOWN)[number];
export const LISTS = ["routes", "services", "queries", "providers"] as const satisfies readonly HomeList[];
export const AGAINST = ["day", "week"] as const;
export type Against = (typeof AGAINST)[number];
