import type { ChartEvent } from "../chart/index.ts";

/** The invented shop the kit is shown with: Comptoir Lune, at 14:43, forty minutes after worker-2 stopped answering. */
export const MINUTE = 60_000;
export const HOUR = 60 * MINUTE;
const on = (hour: number, minute: number) => new Date(2026, 11, 24, hour, minute).getTime();
export const NOW = on(14, 43);
export const START = NOW - 24 * HOUR;
export const RELEASE = on(13, 50);
export const SILENT = on(14, 2);
export const REFUSED = on(14, 15);
export const EVENTS: ChartEvent[] = [{ at: RELEASE, label: "Release 8d1e07" }, { at: SILENT, label: "worker-2 stops answering", tone: "bad" }];

export const random = (n: number, seed: number) => {
  const x = Math.sin(n * 127.1 + seed * 311.7) * 43_758.5453;
  return x - Math.floor(x);
};
/** Slow noise between 0 and 1. */
export const drift = (minute: number, seed: number, width: number) => {
  const [n, share] = [Math.floor(minute / width), (minute / width) % 1];
  return random(n, seed) + (random(n + 1, seed) - random(n, seed)) * share * share * (3 - 2 * share);
};
export const busy = (at: number) => 0.12 + 0.88 * Math.max(0, Math.sin((((at / HOUR - new Date(at).getTimezoneOffset() / 60 + 48) % 24) - 6) / 17 * Math.PI));
export const bump = (at: number) => (at >= RELEASE && at < RELEASE + 8 * MINUTE ? Math.sin(((at - RELEASE) / (8 * MINUTE)) * Math.PI) : 0);
/** One value a minute. Nothing arrived between 11:20 and 11:45. */
export const every = (value: (at: number, minute: number) => number, holes = true) =>
  Array.from({ length: 24 * 60 }, (_, minute) => {
    const at = START + minute * MINUTE;
    return holes && minute >= 1237 && minute < 1262 ? null : value(at, minute);
  });

const requests = (at: number, minute: number) => 560 * busy(at) + (drift(minute, 2, 14) - 0.5) * 150 * busy(at);
const p95 = (at: number, minute: number) => 186 * (0.84 + 0.22 * busy(at) + (drift(minute, 11, 5) - 0.5) * 0.2 + bump(at) * 1.5);
const usual = (at: number, minute: number) => Math.round(drift(minute, 3, 9) * 2.4 * (0.35 + 0.65 * busy(at)));
const PAID = [2, 3, 6, 9, 12, 16, 19, 22, 26, 29, 33, 36, 39, 41];

/** Whole things only: nobody makes 3.7 requests. */
const whole = (value: (at: number, minute: number) => number, holes = true) => every((at, minute) => Math.floor(value(at, minute) + random(minute, 5)), holes);
const jobs = (at: number, minute: number) => (74 * busy(at) + (drift(minute, 41, 7) - 0.5) * 22 * busy(at)) * (at > SILENT ? 0.88 : 1);

export const DATA = {
  waiting: every((at, minute) => (at < SILENT ? usual(at, minute) : PAID.filter((after) => at >= SILENT + (after - 2) * MINUTE).length), false),
  waitingBefore: every((at, minute) => usual(at, minute + 500), false),
  refusedMails: every((at, minute) => (at < REFUSED ? Math.round(3 + 4 * drift(minute, 91, 5)) : Math.round(((at - REFUSED) / (NOW - REFUSED)) * 212)), false),
  requests: whole(requests),
  refused: whole((at, minute) => requests(at, minute) * 0.045 * (0.6 + 0.8 * drift(minute, 31, 9))),
  failed: whole((at, minute) => requests(at, minute) * (0.0011 + bump(at) * 0.028)),
  requestsBefore: whole((at, minute) => requests(at, minute + 700) * 0.96, false),
  failedShare: every((at, minute) => 0.11 * (0.5 + drift(minute, 21, 6)) + bump(at) * 2.8),
  p50: every((at, minute) => p95(at, minute) * 0.3),
  p95: every(p95),
  p99: every((at, minute) => p95(at, minute) * (2 + 0.7 * drift(minute, 15, 4))),
  p95Before: every((at, minute) => 180 * (0.84 + 0.22 * busy(at) + (drift(minute, 19, 5) - 0.5) * 0.2), false),
  jobs: whole(jobs, false),
  jobsFailed: whole((at, minute) => jobs(at, minute) * (0.006 + 0.012 * drift(minute, 43, 8) + bump(at) * 0.1), false),
  orders: whole((at, minute) => 3.1 * busy(at) + (drift(minute, 51, 12) - 0.5) * 0.9 * busy(at), false),
  customers: every((at, minute) => Math.round(41 * busy(at) + (drift(minute, 53, 10) - 0.5) * 9 * busy(at)), false),
  emails: every((at, minute) => (at < SILENT + 13 * MINUTE ? 0.2 + drift(minute, 7, 6) * 0.6 : 0.7 + ((at - SILENT) / MINUTE - 13) * 0.29), false),
  labels: every((at, minute) => (at < SILENT ? 0.1 + drift(minute, 8, 5) * 0.5 : (at - SILENT) / MINUTE), false),
  cpu1: every((at, minute) => 18 + 38 * busy(at) * drift(minute, 61, 3) + (at > SILENT ? 22 : 0)),
  cpu2: every((at, minute) => (at > SILENT ? 1.6 + drift(minute, 62, 3) : 17 + 38 * busy(at) * drift(minute, 63, 3))),
  connections: every((at, minute) => 14 + 34 * busy(at) + drift(minute, 66, 3) * 12 + bump(at) * 41),
  delay: every((at, minute) => 8 + 9 * busy(at) * drift(minute, 67, 3) + bump(at) * 38),
};

export const ms = (value: number) => (value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`);
export const msTick = (value: number) => (value >= 1000 ? `${value / 1000} s` : `${value} ms`);
export const percent = (value: number) => `${Math.round(value)}%`;

/** The last hours of a list, in `count` points. */
export function tail(values: readonly (number | null)[], hours: number, count: number) {
  const from = values.length - hours * 60;
  const size = (hours * 60) / count;
  return Array.from({ length: count }, (_, i) => {
    const part = values.slice(Math.floor(from + i * size), Math.floor(from + (i + 1) * size)).filter((value) => value !== null);
    return part.length ? part.reduce((sum, value) => sum + value, 0) / part.length : null;
  });
}
