import type { FilterJson, SqlJson } from "../../sdk/json/index.ts";
import type { AlertRule, AlertWhen } from "../../sdk/v1.ts";
import { inKeys } from "../boards/names.ts";
import { type Seen, isUnder, nextAfter } from "../definitions/watching.ts";
import { config } from "../config.ts";
import { countedIn, several } from "../lib/asked.ts";
import { ownNames } from "../lib/own-names.ts";
import { DOWN_METRIC, type Heartbeat, nextRun, planOf } from "../state/heartbeats.ts";
import { cronWords } from "./schedules.ts";

/**
 * How an alert stands against its limit, in one shape for all of them: what it may be, what it is now, and how much of the
 * way it has gone. A list draws every bar on this one measure, so the mark of the limit is always at the same place.
 */
export type Sort = "value" | "kept" | "each" | "address";
/** `untold`: it is past its limit, and no alert says so to anyone. */
export type Stands = "firing" | "untold" | "close" | "quiet" | "unchecked" | "paused";
export type Against = {
  /** In `unit`. Null: its limit is not known yet. */
  goal: number | null;
  /** Null: `why` says it. */
  now: number | null;
  unit: string;
  /** What is counted, when it is a count: "query". */
  noun?: string;
  /** 0 is as far from the limit as can be, 1 is on it. */
  spent: number | null;
  why?: /** Not looked at yet. */ "waiting" | /** Fewer events than it asks for. */ "few" | /** Nothing came. */ "none" | /** The job said it failed. */ "failed" | /** Vigie could not hear, or nothing measures it any more. */ "unknown";
};

export function sortOf(when: AlertWhen): Sort {
  if (when.source === "address") return "address";
  if (when.source === "budget" || when.source === "slo-burn") return "kept";
  return when.source === "rule-violation" || (when.source === "question" && when.ask.per) ? "each" : "value";
}

/** From here on it is worth a look before it fires: most of a value, or half of what may fail over weeks. */
const CLOSE = { value: 0.8, each: 0.8, address: 0.8, kept: 0.5 } as const;
export const standsOf = ({ firing, unchecked, paused, watched, sort, against: { spent }, clocked }: { firing: boolean; unchecked: boolean; paused: boolean; /** An alert tells people of it. */ watched: boolean; sort: Sort; against: Against; /** Its way to the limit is only time that passes: it is never close. */ clocked: boolean }): Stands =>
  paused ? "paused" : firing ? "firing" : unchecked ? "unchecked" : !watched && spent !== null && spent > 1 ? "untold" : !clocked && spent !== null && spent >= CLOSE[sort] ? "close" : "quiet";

/** Nothing at all, where there must be some: as far past its limit as can be. */
const GONE = 5;
/** Zero of what is allowed is on the limit at once: a first one is already past it. */
const part = (used: number, may: number) => (may > 0 ? used / may : used > 0 ? 1.3 : 0);

/** How far a number has gone to its limit. `mean`: what is usual, for a limit that is far from it. */
export function spentBy({ now, goal, under, share, mean }: { now: number; goal: number; under: boolean; /** Out of 100. */ share: boolean; mean?: number }): number {
  if (mean !== undefined) return Math.max(0, part(under ? mean - now : now - mean, under ? mean - goal : goal - mean));
  if (!under) return Math.max(0, part(now, goal));
  // Of a share, what counts is what is missing: 99% is far from 85%, and 86% is not.
  if (share) return Math.max(0, part(100 - now, 100 - goal));
  // "20% below yesterday" is a change of -20.
  if (goal < 0) return now < 0 ? now / goal : 0;
  // One run is all it asks for: with one, all is well.
  if (goal <= 1 && now >= goal) return 0;
  return now > 0 ? goal / now : GONE;
}

const MINUTE = 60_000;
/** The time since a job ran, against the time by which it must run again. */
const clocked = (last: number, due: number, now: number): Against => ({ goal: due - last, now: Math.max(0, now - last), unit: "ms", spent: due > last ? Math.max(0, now - last) / (due - last) : null });

export type Checked = { rule: AlertRule; value: number | null; last_checked: number | null; seen: Seen | null; /** Where the limit of one that is far from usual is now, and what is usual. */ usual?: { line: number; mean: number } | null; beat?: Heartbeat };
export function againstOf({ rule, value, last_checked, seen, usual, beat }: Checked, now = Date.now()): Against {
  const { when } = rule;
  const unit = rule.unit ?? "";
  const nothing = (goal: number | null, of = unit): Against => ({ goal, now: null, unit: of, spent: null, why: last_checked === null ? "waiting" : when.source === "question" && (when.atLeast ?? 0) > 1 ? "few" : "none" });
  if (beat) return ofHeartbeat(beat, now);
  switch (when.source) {
    case "budget":
    case "slo-burn": {
      const goal = when.source === "budget" ? when.keep : (seen?.goal ?? null);
      if (seen?.kept === undefined || goal === null) return nothing(goal, "%");
      // One that went too fast in the last hour fires with most of the month still to spend.
      const spent = Math.max(part(100 - seen.kept, 100 - goal), when.source === "budget" ? (value ?? 0) / 100 : part(value ?? 0, rule.above ?? 1));
      return { goal, now: seen.kept, unit: "%", spent };
    }
    case "rule-violation":
      if (seen?.most === undefined || seen.atMost === undefined) return nothing(null);
      return { goal: seen.atMost, now: seen.most, unit: "", noun: seen.noun ?? "query", spent: part(seen.most, seen.atMost) };
    case "late": {
      const by = (rule.above ?? 0) * MINUTE;
      return seen?.last === undefined ? nothing(null, "ms") : clocked(seen.last, nextAfter(when.clock, seen.last) + by, now);
    }
    default: {
      const goal = rule.sigma ? (usual?.line ?? null) : (rule.below ?? rule.above ?? null);
      const noun = when.source === "question" && !unit ? countedIn(when.ask) : when.source === "absence" ? "run" : undefined;
      if (value === null) return { ...nothing(goal), ...(noun && { noun }) };
      const share = unit === "%" && !(when.source === "question" && when.than);
      return { goal, now: value, unit, ...(noun && { noun }), spent: goal === null ? null : spentBy({ now: value, goal, under: isUnder(rule), share, ...(rule.sigma && usual && { mean: usual.mean }) }) };
    }
  }
}
function ofHeartbeat(beat: Heartbeat, now: number): Against {
  const { last_ping: last, grace_seconds, state } = beat;
  const plan = planOf(beat);
  if (last === null) return { goal: null, now: null, unit: "ms", spent: null, why: "none" };
  const due = nextRun(plan, plan && "cron" in plan ? last + 30_000 : last);
  const at: Against = due === null ? { goal: null, now: now - last, unit: "ms", spent: null } : clocked(last, due + grace_seconds * 1000, now);
  return state === "failed" ? { ...at, now: null, spent: 1.3, why: "failed" } : at;
}
/** Its limit is a moment that comes nearer all by itself. */
export const isClocked = ({ source, ...when }: AlertWhen) => source === "late" || isHeartbeat({ source, ...when } as AlertWhen);
export const isHeartbeat = (when: AlertWhen) => when.source === "metric" && when.name === DOWN_METRIC;
const LONG = [[86_400, "day"], [3600, "h"], [60, "min"], [1, "s"]] as const;
/** "02:30", "02:30 Lisbon", "Every 5 min": when a job should run. */
export function planWords(plan: ReturnType<typeof planOf>): string {
  if (!plan) return "Any time";
  if ("cron" in plan) return plan.timezone === config.timezone ? cronWords(plan.cron) : `${cronWords(plan.cron)} ${plan.timezone.split("/").at(-1)!.replaceAll("_", " ")}`;
  const [length, name] = LONG.find(([length]) => plan.every % length === 0)!;
  const n = plan.every / length;
  return n === 1 ? `Every ${{ day: "day", h: "hour", min: "minute", s: "second" }[name]}` : `Every ${n} ${name}${name === "day" ? "s" : ""}`;
}

const THINGS: Record<string, string> = ownNames({ "all:requests": "requests", "all:jobs": "jobs", "all:calls": "calls", "all:queries": "queries", "all:logs": "lines", "all:models": "calls", "all:pages": "pages seen", "all:clicks": "clicks", "all:visits": "visits", "all:queues": "queues", route: "requests", job: "jobs", call: "calls", page: "pages seen", click: "clicks" });
const HOW = { sum: "in all", avg: "on average", min: "at least", max: "at most", p50: "for half of them", p75: "p75", p95: "p95", p99: "p99" } as const;
const thingsIn = (asked: { from: string }, otherwise = "them") => { const { from } = inKeys(asked); return THINGS[from] ?? THINGS[from.slice(0, from.indexOf(":"))] ?? otherwise; };
/** What stands after its figure: "14.3% of requests fail", "306 ms p95", "31 queries in one request". */
export function saidAfter(when: AlertWhen, noun?: string): string {
  switch (when.source) {
    case "address": return "without a good answer";
    case "budget": case "slo-burn": return "went well";
    case "late": return "since it ran";
    case "rule-violation": return `${noun === "call" ? "calls" : "queries"} in one request`;
    case "task-failure-rate": return "of jobs fail";
    case "request-error-rate": return "of requests fail";
    case "route-p95": return "p95";
    case "oldest-due": return "waited so far";
    case "absence": return "runs";
    case "log-count": return "lines";
    case "new-error": return "new errors";
    case "sql": return "";
    case "metric": return isHeartbeat(when) ? "since it ran" : when.agg === "max" ? "at most" : when.agg === "latest" ? "now" : "on average";
    case "question": {
      const { from, measure } = inKeys(when.ask);
      const things = thingsIn({ from }, "of them");
      if (when.than) return "more than before";
      // "4.2% of requests", and nothing more after a figure that is no part of anything.
      if (when.ask.dividedBy) return when.ask.percent && when.ask.dividedBy.measure === "count" ? `of ${thingsIn(when.ask.dividedBy)}` : "";
      if (when.ask.minus) return "";
      if (measure === "count") return `${things === "of them" ? "" : things}${when.ask.per ? ` in one ${when.ask.per === "task" ? "job" : "request"}` : ""}`.trim();
      if ("share" in measure) return `of ${things === "of them" ? "them" : things} ${wentOf(measure.share)}`.trim();
      if ("uniq" in measure) return `different ${several(measure.uniq)}`;
      const [how] = Object.keys(measure) as [keyof typeof HOW];
      return HOW[how] ?? "";
    }
  }
}
function wentOf(share: FilterJson | SqlJson): string {
  if ("$sql" in share) return "";
  const { outcome, status } = share as FilterJson;
  if (outcome === "failed") return "fail";
  if (outcome === "succeeded") return "go well";
  if (typeof status === "object" && status !== null) return "below" in status || "atMost" in status ? "go well" : "above" in status || "atLeast" in status ? "fail" : "";
  return typeof outcome === "string" ? outcome : "";
}
