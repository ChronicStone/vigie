import type { Only, Trigger } from "@server/triggers/model.ts";
import type { Kind } from "../kit/index.ts";

type When = Trigger["when"];
export const WHEN: Record<When, string> = { "issue.new": "New issue", "issue.came_back": "Issue back", "alert.fired": "Alert", "alert.worse": "Alert worse" };
const ON: Record<When, string> = { "issue.new": "a new issue", "issue.came_back": "an issue that is back", "alert.fired": "an alert", "alert.worse": "a worse alert" };
/** "On a new issue, an alert" */
export const startsOn = (when: readonly When[]) => (when.length ? `On ${when.map((one) => ON[one]).join(", ")}` : "No trigger starts it");
export const ofAlerts = (when: When) => when.startsWith("alert.");
export const kindOf = (when: When): Kind => (ofAlerts(when) ? "bell" : "issue");

/** "shop-ops", "shop-ops, desk", everyone, or nobody yet. */
export const thenOf = (tells: readonly string[] | null) => (tells ? tells.join(", ") || "Nobody" : "Everyone");
/** Whom it tells once one of the channels is turned on or off. Null is everyone. None stays none: saving asks for one. */
export function tellsWith(tells: readonly string[] | null, name: string, on: boolean, channels: readonly string[]) {
  if (on) return [...channels.filter((one) => tells?.includes(one)), name];
  return channels.filter((one) => one !== name && (tells?.includes(one) ?? true));
}

/** What it is called until someone names it: "New issue, checkout". */
export const nameOf = (when: When, { service, error }: Only, alert?: string) => [WHEN[when], alert ?? error ?? service].filter(Boolean).join(", ");

/** As wide as its longest name needs, between what the drawing has and what the page can give. */
export const widthFor = (names: readonly string[], least: number, most: number, icon = 0) => Math.round(Math.min(most, Math.max(least, ...names.map((name) => name.length * 7.7 + icon + 32))));
/** Over a page that is not the list. */
export const LIST = { label: "Automations", to: "/alerts/triggers" };
export const AGENT = { t3: "T3 Code", claude: "Claude Code", agent: "Any address" } as const;
