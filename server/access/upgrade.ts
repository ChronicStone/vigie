import { type Database } from "bun:sqlite";
import { AUTH_MIGRATIONS } from "../state/migrations/auth.ts";
import { apply, isBehind, keepCopy } from "../state/migrations/run.ts";
import { saveBuiltInRoles } from "./store.ts";
import { type V1Server } from "./v1.ts";

/** Brings `auth.db` to this version, or stops the start and leaves the data as it was. */
export async function upgradeAccess(db: Database, steps: { identity: () => Promise<void>; describeV1: () => Promise<V1Server> }) {
  const behind = isBehind(db, AUTH_MIGRATIONS);
  if (behind) keepCopy(db);
  await steps.identity();
  if (behind) apply(db, AUTH_MIGRATIONS, await steps.describeV1());
  saveBuiltInRoles(db);
}
