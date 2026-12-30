/**
 * Imported first in bin/server.ts, so that what the app loads after it is followed. All there is to say is in config/vigie.ts.
 */
import { start } from "@vigiejs/adonis/start";

await start(() => import("#config/vigie"));
