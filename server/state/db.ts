import { config } from "../config.ts";
import { VIGIE_MIGRATIONS } from "./migrations/vigie.ts";
import { upgrade } from "./migrations/run.ts";
import { openDatabase } from "./open.ts";

/** Mutable state: issues, alert state, dashboards, saved views, tokens. Telemetry itself stays in ClickHouse. */
export const db = openDatabase(config.stateFile);
upgrade(db, VIGIE_MIGRATIONS);
