import { enter } from "../access/door.ts";
import { projectNamed } from "../access/store.ts";
import { HttpError } from "../lib/http-error.ts";
import { authDb } from "../state/auth-db.ts";
import { tokenOf } from "../state/tokens.ts";
import { type BrowserKey } from "./browser.ts";
import { type Origin } from "./origin.ts";

/** Null when the key opens nothing, or its project no longer takes telemetry. */
export function senderOf(key: string): { id: string; origin: Origin; browser: BrowserKey | null } | null {
  const token = tokenOf(key);
  if (!token) return null;
  try {
    const { project, environment } = enter(token.access, "telemetry:send");
    const receiving = projectNamed(authDb, project);
    return receiving && !receiving.archived ? { id: token.id, origin: { project: { id: receiving.id, dataKey: receiving.dataKey }, environment }, browser: token.browser } : null;
  } catch (error) {
    if (error instanceof HttpError) return null;
    throw error;
  }
}
export const originOf = (key: string): Origin | null => senderOf(key)?.origin ?? null;
