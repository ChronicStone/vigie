import { type AlarmRecord } from "../answers/alarm-record.ts";
import { readable } from "../state/readable.ts";

const DAYS = 30;
/** acted: someone took it or wrote what they did, on its page. */
type Incident = { id: number; alert_id: string; started: number; acted?: boolean | number };
type Said = { target: string; verdict: string; at: number };

/**
 * How often each alert was right. What someone says about an alert is about the last time it fired before that: "expected"
 * makes it wrong, anything else means there was something to do. The last word on each firing counts, and without one,
 * a firing that someone acted on was right. The page of an alert counts the same way, in caughtSince.
 */
export function scoreOf(incidents: readonly Incident[], said: readonly Said[]): Map<string, AlarmRecord> {
  const scores = new Map<string, AlarmRecord>();
  for (const [alert, fired] of Map.groupBy(incidents, ({ alert_id }) => alert_id)) {
    const words = new Map<number, string>();
    for (const { verdict, at } of said.filter(({ target }) => target === alert).toSorted((a, b) => a.at - b.at)) {
      const about = fired.filter(({ started }) => started <= at).toSorted((a, b) => b.started - a.started)[0];
      if (about) words.set(about.id, verdict);
    }
    const wrong = [...words.values()].filter((verdict) => verdict === "expected").length;
    const acted = fired.filter((one) => one.acted && !words.has(one.id)).length;
    scores.set(alert, { fired: fired.length, right: words.size - wrong + acted, wrong, days: DAYS });
  }
  return scores;
}

export function alarmScores(now = Date.now()): (alert: string) => AlarmRecord {
  const from = now - DAYS * 86_400_000;
  const incidents = readable().query<Incident, [number]>("SELECT id, alert_id, started, owner IS NOT NULL OR id IN (SELECT incident_id FROM incident_activity) AS acted FROM incidents WHERE started >= ?").all(from);
  const said = readable().query<Said, [number]>("SELECT target, verdict, at FROM verdicts WHERE kind = 'alert' AND undone_at IS NULL AND at >= ?").all(from);
  const scores = scoreOf(incidents, said);
  return (alert) => scores.get(alert) ?? { fired: 0, right: 0, wrong: 0, days: DAYS };
}
