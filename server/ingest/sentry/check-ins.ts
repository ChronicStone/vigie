import { ownNames } from "../../lib/own-names.ts";
import { config } from "../../config.ts";
import { checkPlan, heardOf, type Plan, type Said } from "../../state/heartbeats.ts";
import { normalizeEnvironment } from "../normalize.ts";
import { type Origin } from "../origin.ts";
import { type Json } from "./envelope.ts";

const UNITS: Record<string, number> = ownNames({ minute: 60, hour: 3_600, day: 86_400, week: 604_800, month: 2_592_000, year: 31_536_000 });
const object = (value: unknown): Json => (value && typeof value === "object" ? (value as Json) : {});
const minutes = (value: unknown) => (typeof value === "number" && value > 0 ? Math.round(value * 60) : null);

function planFrom({ schedule, timezone }: Json): Plan {
  const { type, value, unit } = object(schedule);
  const every = UNITS[String(unit)];
  const plan: Plan = type === "crontab" && typeof value === "string" ? { cron: value, timezone: typeof timezone === "string" ? timezone : "UTC" } : type === "interval" && typeof value === "number" && every ? { every: value * every } : null;
  try {
    checkPlan(plan);
    return plan;
  } catch {
    // Its runs still count. Only when it runs next stays unknown.
    return null;
  }
}

const SAID: Record<string, Said["what"]> = ownNames({ in_progress: "start", ok: "ok", error: "failed" });

/** What `Sentry.captureCheckIn` and `Sentry.withMonitor` send. */
export function checkIn(payload: Json, { project, environment }: Origin) {
  const what = SAID[String(payload.status)];
  const name = typeof payload.monitor_slug === "string" ? payload.monitor_slug.slice(0, 200) : "";
  if (!what || !name) return;
  const setup = object(payload.monitor_config);
  heardOf(
    {
      project: project.id,
      environment: environment ?? normalizeEnvironment(typeof payload.environment === "string" ? payload.environment : config.ingest.defaultEnvironment),
      name,
      ...(setup.schedule !== undefined && { plan: planFrom(setup), grace: minutes(setup.checkin_margin) ?? 60, most: minutes(setup.max_runtime) }),
    },
    { what, run: typeof payload.check_in_id === "string" ? payload.check_in_id.slice(0, 100) : null, took: typeof payload.duration === "number" && payload.duration >= 0 ? Math.round(payload.duration * 1000) : null },
  );
}
