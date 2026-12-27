import { join } from "node:path";
import { config } from "../config.ts";
import { openDatabase } from "./open.ts";

/**
 * Who exists and what they may do: better-auth's tables, and Vigie's projects, roles, grants and tokens.
 * One file, so removing a person removes their access in the same transaction.
 */
export const authDb = openDatabase(join(config.dataDir, "auth.db"));
