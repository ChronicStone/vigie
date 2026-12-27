import { db } from "../../server/state/db.ts";
import { workOutPast, workOutToday } from "../../server/state/totals.ts";

/** What the upgrade does to metrics that a test wrote straight in their tables, as an earlier Vigie would have. */
export async function upgradeTotals() {
  db.query("DELETE FROM settings WHERE key LIKE 'metrics worked out until%'").run();
  await workOutToday();
  await workOutPast(0);
}
