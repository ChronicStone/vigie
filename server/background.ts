import { forVigie } from "./access/reading.ts";
import { policyOf } from "./access/store.ts";
import { evaluateAlerts, isUnread } from "./alerts.ts";
import { forgetOldTokens } from "./api/agents.ts";
import { remindOfTokens } from "./api/keys.ts";
import { keepFlows } from "./definitions/flow-lines.ts";
import { runMonitors } from "./api/uptime.ts";
import { tellGithub } from "./github/watch.ts";
import { watchHeartbeats } from "./heartbeats.ts";
import { config } from "./config.ts";
import { measureDatabase } from "./database-figures.ts";
import { mirrorOnce, settleMirror } from "./mirror.ts";
import { forgetApprovals } from "./state/approvals.ts";
import { forgetAudit } from "./state/audit.ts";
import { hears, HEARS_EVERY } from "./state/hearing.ts";
import { forgetRefused, ingestStats, onDisk } from "./ingest/pipeline.ts";
import { forgetHappenings, settleHappenings } from "./state/happenings.ts";
import { letGo } from "./state/retention.ts";
import { carryOut } from "./triggers/carry-out.ts";
import { reactTo } from "./triggers/react.ts";
import { forgetSessions } from "./triggers/sessions.ts";
import { forgetSnapshots } from "./state/snapshots.ts";
import { forgetMaps } from "./state/source-maps.ts";
import { forwardAudit, forwardedUpTo } from "./state/audit-forward.ts";
import { writePastRuns } from "./state/run-past.ts";
import { findPast, workOutPast } from "./state/totals.ts";
import { authDb } from "./state/auth-db.ts";
import { agentsSignIn } from "./auth/oauth.ts";
import { forgetUnusedAgents } from "./auth/unused-agents.ts";

/** Runs this again and again, one at a time: a slow turn makes the next one wait. `first` is when it starts, if that is sooner. */
function every(ms: number, what: string, run: () => unknown, first?: number) {
  let running = false;
  const turn = async () => {
    if (running) return;
    running = true;
    try {
      await run();
    } catch (error) {
      console.error(`${what} failed:`, error);
    } finally {
      running = false;
    }
  };
  setInterval(() => void turn(), ms);
  if (first !== undefined) setTimeout(() => void turn(), first);
}

const { auditForward } = config;
/** Rows the other side does not have yet stay, however old. */
export const forgetOldAudit = () => forgetAudit(Date.now() - policyOf(authDb).auditDays * 86_400_000, auditForward.url ? forwardedUpTo() : undefined);

export function startBackground() {
  every(HEARS_EVERY, "Writing down that Vigie hears", () => hears());
  every(30_000, "Looking at heartbeats", () => watchHeartbeats(), 2000);
  let checked = 0;
  every(1000, "Checking the alerts", async () => {
    if (Date.now() - checked < (isUnread() ? 3000 : 30_000)) return;
    checked = Date.now();
    await forVigie(() => evaluateAlerts(() => onDisk().map(({ table }) => table)));
  }, 2000);
  every(2000, "Reacting to what happened", async () => {
    await settleHappenings(Date.now(), ingestStats.spooled > 0);
    await reactTo();
  }, 2000);
  every(15_000, "Making the changes people allowed", () => carryOut(), 15_000);
  every(60_000, "Telling GitHub", () => tellGithub(), 20_000);
  every(60_000, "Measuring the database", () => forVigie(measureDatabase), 4000);
  every(5000, "Mirror of the jobs", () => forVigie(mirrorOnce));
  every(60_000, "Looking for jobs that left the app", () => forVigie(settleMirror), 15_000);
  const forget = () => {
    forgetOldAudit();
    forgetApprovals();
    forgetHappenings();
    forgetSessions();
  };
  forget();
  every(3_600_000, "Forgetting old audit rows, approvals and happenings", forget);
  every(3_600_000, "Letting go of old telemetry", letGo, 10_000);
  every(3_600_000, "Letting go of refused rows", async () => forgetRefused(), 15_000);
  every(3_600_000, "Forgetting old source maps", () => forgetMaps());
  every(3_600_000, "Deleting shared copies that have ended", () => forgetSnapshots(), 5000);
  every(3_600_000, "Forgetting old agent tokens", () => forgetOldTokens());
  if (agentsSignIn) every(60_000, "Forgetting agents that nobody connected", () => forgetUnusedAgents(authDb), 10_000);
  every(3_600_000, "Looking for keys about to stop", () => remindOfTokens(), 0);
  every(60_000, "Writing down the steps of flows", keepFlows, 3_000);
  // One after the other: a small server has the memory for one.
  every(60_000, "Counting what came before the upgrade", async () => {
    await findPast();
    await writePastRuns();
    await workOutPast();
  }, 0);
  if (auditForward.url) {
    // From this start on, before anything is written that should go along.
    forwardedUpTo();
    every(5000, "Sending the audit log", () => forwardAudit(auditForward));
  }
  if (process.env.VIGIE_UPTIME === "off") return;
  every(60_000, "Checking the addresses", () => forVigie(runMonitors), 3000);
}
