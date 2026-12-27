import { type Database } from "bun:sqlite";
import { COMMAND_LINE } from "./command-line-name.ts";

/**
 * Any program may say that it is an agent, before anyone here has said yes to it. Each is a row that nobody asked for, so
 * those that no person ever connected go after a day, and sooner when there are too many: a program asks a person right
 * after it said who it is. One that was connected stays, also when that has ended: it asks again under the same id.
 */
const DAY = 86_400_000;
const MOST_WAITING = 1_000;

export function forgetUnusedAgents(db: Database, now = Date.now()) {
  return db
    .query(
      `DELETE FROM oauthClient WHERE clientId IN (
        SELECT clientId FROM (
          SELECT clientId, createdAt, row_number() OVER (ORDER BY createdAt DESC, rowid DESC) AS nth FROM oauthClient
          WHERE clientId != ?1 AND userId IS NULL AND clientId NOT IN (SELECT client_id FROM agent_grant)
        ) WHERE createdAt < ?2 OR nth > ?3)`,
    )
    .run(COMMAND_LINE, new Date(now - DAY).toISOString(), MOST_WAITING).changes;
}
