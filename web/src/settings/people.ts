import type { Held } from "@server/access/grants.ts";
import type { PersonRow } from "@server/api/people-page.ts";
import type { peoplePageFn } from "../fns/settings.ts";
import { left } from "./words.ts";

export type People = Awaited<ReturnType<typeof peoplePageFn>>;

export const isAsking = ({ held, isOff }: PersonRow) => !held.length && !isOff;
/** What was given to them by hand. What a team, the directory or a file gives is changed there. */
export const ownOf = (held: readonly Held[], of: "person" | "team" = "person") => held.filter(({ holder, from }) => holder.type === of && (from === "manual" || from === "v1"));

/** "On", "Off", or how long somebody who needs one still has. */
export function secondFactorOf({ twoFactor, owes }: PersonRow, now: number): { says: string; isLate: boolean } {
  if (twoFactor) return { says: "On", isLate: false };
  if (!owes) return { says: "Off", isLate: false };
  if (owes.by === null) return { says: "Missing", isLate: true };
  return { says: owes.by <= now ? "Overdue" : `${left(owes.by, now)} left`, isLate: true };
}
