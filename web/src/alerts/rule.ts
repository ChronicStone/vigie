import type { AlertRule, AlertWhen } from "@sdk";

/** What people call an address: without its https, and without a path when there is none. */
export const hostOf = (url: string) => {
  try {
    const { host, pathname } = new URL(url);
    return `${host}${pathname === "/" ? "" : pathname}`;
  } catch {
    return "";
  }
};
/** What a job outside says of itself. Its alert is made with it, and holds no limit of its own. */
export const isBeat = ({ when }: AlertRule) => when.source === "metric" && when.name === "vigie.heartbeat.down";

const UNITS = { s: 1, m: 60, h: 3600, d: 86_400 };
export const secondsOf = (window: string | undefined) => (window ? (Number.parseInt(window) || 0) * (UNITS[window.at(-1) as "s"] ?? 1) : 0);
export const windowOf = (minutes: number) => (minutes % 60 === 0 ? `${minutes / 60}h` : `${minutes}m`);

/** Two digits that mean something: 800, 1200, 0.7. */
export const round = (value: number) => (value === 0 ? 0 : Number(value.toPrecision(2)));
/** Over nearly everything of the last thirty days: a line that would have let the usual pass. */
export function usualLine(values: readonly (number | null)[]): number | null {
  const known = values.filter((value) => value !== null).toSorted((a, b) => a - b);
  if (known.length < 12) return null;
  const line = round(Math.max(known[Math.floor(known.length * 0.995)]! * 1.25, 1));
  // Of what is counted there is never a half.
  return known.every(Number.isInteger) ? Math.ceil(line) : line;
}

const FAMILY: Record<AlertWhen["source"], string> = { question: "Metric", budget: "Objective", late: "No activity", "route-p95": "Route", "request-error-rate": "Requests", "task-failure-rate": "Jobs", "oldest-due": "Jobs", absence: "No activity", "log-count": "Log pattern", "new-error": "New error", metric: "Metric", "slo-burn": "Objective", "rule-violation": "Each request", sql: "SQL", address: "Address" };
export const familyOf = (rule: AlertRule) => (rule.sigma ? "Anomaly" : FAMILY[rule.when.source]);
