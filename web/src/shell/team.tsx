import { type Work, useTeam } from "@web/lib/known.ts";
import { Tag } from "../kit/index.ts";

/** The team that looks after it, or nothing. `team`: when the server already said who. */
export function Team({ team, ...work }: Work & { team?: string | null }) {
  const found = useTeam(work);
  const name = team ?? found;
  return name ? <Tag tone="quiet">{name}</Tag> : null;
}
