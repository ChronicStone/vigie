import { join } from "node:path";
import { config } from "../config.ts";
import { VIGIE_MIGRATIONS } from "./migrations/vigie.ts";
import { upgrade } from "./migrations/run.ts";
import { openDatabase } from "./open.ts";

/** Mutable state: issues, alert state, dashboards, saved views, tokens. Telemetry itself stays in ClickHouse. */
export const db = openDatabase(process.env.VIGIE_STATE_DB ?? join(config.dataDir, "vigie.db"));
upgrade(db, VIGIE_MIGRATIONS);
