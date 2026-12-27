import type { Only, Trigger } from "@server/triggers/model.ts";
import type { Kind } from "../kit/index.ts";

type When = Trigger["when"];
export const WHEN: Record<When, string> = { "issue.new": "New issue", "issue.came_back": "Issue back", "alert.fired": "Alert", "alert.worse": "Alert worse" };
export const ofAlerts = (when: When) => when.startsWith("alert.");
export const kindOf = (when: When): Kind => (ofAlerts(when) ? "bell" : "issue");

/** "shop-ops", "shop-ops, desk", or everyone. */
export const thenOf = (tells: readonly string[] | null) => tells?.join(", ") ?? "Everyone";

/** What it is called until someone names it: "New issue, checkout". */
export const nameOf = (when: When, { service, error }: Only, alert?: string) => [WHEN[when], alert ?? error ?? service].filter(Boolean).join(", ");

/** As wide as its longest name needs, between what the drawing has and what the page can give. */
export const widthFor = (names: readonly string[], least: number, most: number, icon = 0) => Math.round(Math.min(most, Math.max(least, ...names.map((name) => name.length * 7.7 + icon + 32))));
/** Over a page that is not the list. */
export const LIST = { label: "Triggers", to: "/alerts/triggers", under: { label: "Alerts", to: "/alerts" } };
export const AGENT = { t3: "T3 Code", claude: "Claude Code", agent: "Any address" } as const;
