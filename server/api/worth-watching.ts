import type { AlertRule } from "../../sdk/v1.ts";
import { evaluateRule } from "../alerts.ts";
import { config } from "../config.ts";
import { isWatched, measuredNow } from "../definitions/watching.ts";
import { type Against, againstOf, isClocked, sortOf, type Stands, standsOf } from "./alert-standing.ts";
import { seconds, subjectOf } from "./alerts.ts";
import { providerBoard } from "./providers.ts";
import { lateAfter, readQueues } from "./queues.ts";
import { FEWEST, routeList } from "./routes.ts";
import { plans } from "./schedules.ts";

const [MINUTE, DAY] = [60_000, 86_400_000];
/** As many as a screen holds: it is a beginning, and not the list of all that could be watched. */
const MOST = 10;

type Could = { name: string; /** What is measured, in two or three words. */ measure: string; /** When it has a name people use, or is all of them. */ only?: string; rule: AlertRule };
/** What an alert could be on, with the limit Vigie would give it and how it stands against it now. */
export type Worth = Could & Omit<ReturnType<typeof subjectOf>, "watches" | "measure"> & { id: string; only: string; against: Against; stands: Stands };

const FAILS = { share: { status: { atLeast: 500 } } } as const;
const LOST = { share: { outcome: "failed" } } as const;
const most = <T>(rows: readonly T[], by: (row: T) => number, n: number) => rows.filter((row) => by(row) > 0).toSorted((a, b) => by(b) - by(a)).slice(0, n);

/** The places of this app where an alert is most often wanted, the worst of each sort: what waits, who refuses, what fails, what is slow, what must run. */
async function could(env: string, now: number): Promise<Could[]> {
  const day = { env, from: now - DAY, to: now };
  const [{ queues }, { providers }, { rows: routes }] = await Promise.all([readQueues(day), providerBoard(day), routeList(day)]);
  // Enough of them in each hour, or its alert would nearly never judge.
  const busy = routes.filter(({ calls }) => calls >= FEWEST * 24);
  const clock = plans(env).find(({ plan }) => plan.every >= MINUTE);
  const share = { above: 5, unit: "%", window: "1h" } as const;
  const p95 = { measure: { p95: "duration" }, unit: "ms", window: "1h", atLeast: FEWEST } as const;
  const slow = (ask: object, above: number): AlertRule => ({ when: { source: "question", ask: { from: "all:requests", ...ask, measure: p95.measure }, atLeast: p95.atLeast }, above, unit: p95.unit, window: p95.window });
  return [
    ...most(queues, ({ oldest }) => oldest, 2).map(({ id }): Could => ({ name: `${id} waits too long`, measure: "Oldest run waiting", rule: { when: { source: "oldest-due", kind: id }, above: lateAfter() / 1000, unit: "s", window: "5m" } })),
    ...most(providers, ({ calls, failed }) => calls * failed, 2).map(({ host, name }): Could => ({ name: `${name} refuses`, only: name, measure: "Refused", rule: { when: { source: "question", ask: { from: "all:calls", where: [{ host }], measure: LOST }, atLeast: 5 }, ...share } })),
    ...most(queues, ({ gaveUp }) => gaveUp, 1).map(({ id }): Could => ({ name: `${id} fails`, measure: "Runs failed", rule: { when: { source: "question", ask: { from: `job:${id}`, measure: LOST }, atLeast: 5 }, ...share } })),
    ...most(busy, (one) => one.p95, 1).map(({ id, method, route }): Could => ({ name: `${id} is slow`, measure: "p95", rule: slow({ where: [{ method, route }] }, 1000) })),
    ...(routes.length ? [
      { name: "Requests are slow", only: "All requests", measure: "p95", rule: slow({}, 2000) },
      { name: "Requests fail", only: "All requests", measure: "Error rate", rule: { when: { source: "question", ask: { from: "all:requests", measure: FAILS }, atLeast: 5 }, ...share, above: 2 } } as Could,
    ] : []),
    ...(clock ? [{ name: `${clock.kind} is late`, measure: "Since its last run", rule: { when: { source: "late", runs: { from: `job:${clock.kind}` }, clock: { every: `${clock.plan.every / MINUTE}m` } }, above: Math.ceil(clock.grace / MINUTE), unit: "min", window: "5m" } } as Could] : []),
    { name: "A new error appears", measure: "Last hour", rule: { when: { source: "new-error" }, above: 0, window: "1h" } },
  ];
}

/** While nothing is watched: what would fire now first, the furthest past its limit on top, then the nearest to it. The figure is the one the alert itself would read. */
export async function worthWatching(now = Date.now()): Promise<Worth[]> {
  const env = config.alertEnvironment;
  const all = await Promise.all((await could(env, now)).slice(0, MOST).map(async ({ name, measure, only, rule }): Promise<Worth[]> => {
    const read = await (isWatched(rule.when) ? measuredNow(rule.when, seconds(rule.window) * 1000, env, now) : evaluateRule(rule, env).then((value) => ({ value, seen: undefined }))).catch(() => null);
    // One that cannot be read now is not worth a line.
    if (!read || read.value === null) return [];
    const [against, sort] = [againstOf({ rule, value: read.value, last_checked: now, seen: read.seen ?? null }, now), sortOf(rule.when)];
    const { watches, mono, kind } = subjectOf(rule.when);
    return [{ id: name, name, rule, kind, measure, only: only ?? watches, ...(mono && !only && { mono }), against, stands: standsOf({ paused: false, firing: false, unchecked: false, watched: false, sort, against, clocked: isClocked(rule.when) }) === "untold" ? "untold" : "quiet" }];
  }));
  return all.flat().toSorted((a, b) => Number(b.stands === "untold") - Number(a.stands === "untold") || (b.against.spent ?? 0) - (a.against.spent ?? 0));
}
