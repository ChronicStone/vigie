import { type Duration, type FilterJson, type SelectionJson, type SqlJson } from "./signal.ts";

export type MeasureJson =
  | "count"
  | { uniq: string }
  | { sum: string }
  | { avg: string }
  | { min: string }
  | { max: string }
  | { p50: string }
  | { p75: string }
  | { p95: string }
  | { p99: string }
  /** The percentage of events that match. */
  | { share: FilterJson };

/** The second of two metrics that are read as one. It is narrowed and split as the first one is. */
export type OtherJson = SelectionJson & { measure: MeasureJson };

/** A question whose answer is a number, or one number per group, or one per moment. */
export type AskJson = SelectionJson & {
  measure: MeasureJson;
  /** A / B: this one, divided by another. Where the other is nothing there is no answer, and never a 0. */
  dividedBy?: OtherJson;
  /** Of A / B: read as a percentage, "3%" and not "0.03". */
  percent?: true;
  /** A - B: this one, less another of the same unit. */
  minus?: OtherJson;
  by?: readonly string[];
  over?: "auto" | Duration;
  /** Its own period, which ends when the one on screen does. */
  last?: Duration;
  /** Measures inside each request or run first, then keeps the worst. */
  per?: "request" | "task";
  /** How many groups to keep, the largest first. */
  top?: number;
};

/** A question whose answer is the events themselves, newest first. */
export type ListJson = SelectionJson & { rows: readonly string[]; limit?: number; last?: Duration };

/** Every question Vigie can be asked. Dashboards, alerts, page addresses, the API and agents all carry this. */
export type QueryJson = AskJson | ListJson | SqlJson;
