import type { Stands } from "@server/api/alert-standing.ts";
import type { GroupHead } from "../kit/index.ts";

/** The names of the groups, in the order of the list. */
export const GROUPS: Record<Stands, string> = { firing: "Firing", untold: "Not notified", close: "Close", unchecked: "Not checked", quiet: "Quiet", paused: "Paused" };
export const HEADS: Record<string, GroupHead> = { [GROUPS.firing]: { tone: "bad" }, [GROUPS.untold]: { tone: "bad" }, [GROUPS.close]: { tone: "warn" }, [GROUPS.unchecked]: { tone: "quiet" }, [GROUPS.quiet]: { tone: "good" }, [GROUPS.paused]: { tone: "quiet" } };
