import type { Against, Stands } from "@server/api/alert-standing.ts";
import type { GroupHead } from "../kit/index.ts";
import { figure, length, share, times } from "../lib/say.ts";

const HOUR = 3_600_000;
/** Once it is hours, their minutes say nothing: `from` how many. */
const hours = (ms: number, from: number) => (ms >= from * HOUR && ms < 48 * HOUR ? `${Math.round(ms / HOUR)} h` : length(ms));
const said = (value: number, unit: string, from = 10) => (value === 0 && unit !== "%" ? "0" : unit === "%" ? (value < 0 ? `−${share(-value / 100)}` : share(value / 100)) : unit === "ms" && value >= HOUR ? hours(value, from) : figure(value, unit));

/** "5%", "20 queries", "1.5 s": where the limit is, as it was typed. Empty while it is not known. */
export const limitSaid = ({ goal, unit, noun }: Against) => (goal === null ? "" : noun ? times(goal, noun) : said(goal, unit).replace(/\.(\d*?)0+(?!\d)/, (_, kept: string) => kept && `.${kept}`));
const WHY = { waiting: "", few: "Too few", none: "Nothing", failed: "Failed", unknown: "Not known" } as const;
/** "14.3%", "31", "21 h": what it is now, or in a word why that is not known. */
export const nowSaid = ({ now, unit, why }: Against) => (now === null ? WHY[why ?? "none"] : said(now, unit, 3));

/** The names of the groups, in the order of the list. */
export const GROUPS: Record<Stands, string> = { firing: "Firing", untold: "Not notified", close: "Close", unchecked: "Not checked", quiet: "Quiet", paused: "Paused" };
export const HEADS: Record<string, GroupHead> = { [GROUPS.firing]: { tone: "bad" }, [GROUPS.untold]: { tone: "bad" }, [GROUPS.close]: { tone: "warn" }, [GROUPS.unchecked]: { tone: "quiet" }, [GROUPS.quiet]: { tone: "good" }, [GROUPS.paused]: { tone: "quiet" } };
/** The end of every bar is a third past the limit, so that its mark is at the same place on all of them. */
export const END = 1 / 0.76;
