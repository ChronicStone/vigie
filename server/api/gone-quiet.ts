import { FEWEST } from "./routes.ts";

/** How often something was called, a minute at a time, on each side of a release. */
export type Rhythm = { kind: "route" | "job" | "provider"; method: string; name: string; before: number[]; after: number[];
  /** The calls of the people Vigie knows, without those of whoever calls most, and how many people that was before. */ shared?: { people: number; before: number[]; after: number[] } };
export type Fewer = Pick<Rhythm, "kind" | "method" | "name"> & { quiet: boolean; /** Calls a minute, before and since. */ was: number; is: number };

/** The machines of the version before still answer for a moment. */
const LAST_CALLS = 5;
/** Called in twenty different minutes at least: what was called a thousand times in ten of them was an import, and it is over. */
const MINUTES = 20;
/** Silent for ten minutes at least, for three times its longest silence before, and for as long as twenty calls would have taken. */
const SILENT = 10;
const SILENCES = 3;
/** Half its calls are missing, of a hundred at least, and it is called less than in its calmest quarter of an hour. */
const DROPPED = 100;
/** With fewer people, or nobody known, it may be one open tab that was closed: nothing is said. */
const PEOPLE = 5;
const QUARTER = 15;

const sum = (all: readonly number[]) => all.reduce((total, n) => total + n, 0);
const mean = (all: readonly number[]) => sum(all) / Math.max(1, all.length);
function longestSilence(minutes: readonly number[]) {
  let [longest, silent] = [0, 0];
  for (const n of minutes) longest = Math.max(longest, (silent = n ? 0 : silent + 1));
  return longest;
}
const quarters = (minutes: readonly number[]) => Array.from({ length: Math.floor(minutes.length / QUARTER) }, (_, i) => mean(minutes.slice(minutes.length - (i + 1) * QUARTER, minutes.length - i * QUARTER)));

type Pace = { was: number; is: number };
/** All the calls of each kind, a minute. */
const totalsOf = (all: readonly Rhythm[]) => new Map([...Map.groupBy(all, ({ kind }) => kind)].map(([kind, own]): [Rhythm["kind"], Pace] => [kind, { was: sum(own.map(({ before }) => mean(before))), is: sum(own.map(({ after }) => mean(after))) }]));

/** Many calls in a few minutes, such as an import. Once it is over, the app is not called less: nobody else left. */
const cameAtOnce = (minutes: readonly number[]) => minutes.filter(Boolean).length < MINUTES && sum(minutes) >= DROPPED;

/**
 * What is called less since a release, or no more. Each is held against its own hour before, and against the others of its kind:
 * when they are all called less it is the evening, or the app is down, and none of them is named.
 */
export function fewerCalls(all: readonly Rhythm[], totals = totalsOf(all)): Fewer[] {
  const steady = new Map([...totals].map(([kind, total]): [Rhythm["kind"], Pace] => {
    const atOnce = all.filter((one) => one.kind === kind && cameAtOnce(one.before));
    return [kind, { was: total.was - sum(atOnce.map(({ before }) => mean(before))), is: total.is - sum(atOnce.map(({ after }) => mean(after))) }];
  }));
  return all.flatMap(({ before, after, shared, ...one }) => {
    // It would be named for nothing, and it is not among the others either.
    if (cameAtOnce(before)) return [];
    const was = mean(before);
    const beside = { was: steady.get(one.kind)!.was - was, is: steady.get(one.kind)!.is - mean(after) };
    // Alone, or among a few calls: there is nothing to hold it against but itself.
    const traffic = beside.was * before.length < FEWEST ? 1 : Math.min(1, beside.is / beside.was);
    if (traffic < 0.5) return [];
    const found = lessOf(before, after, traffic);
    if (!found) return [];
    const several = shared !== undefined && shared.people >= PEOPLE;
    const byItself = one.kind === "job" && !shared?.people && likeClock(before);
    // It must hold for the others too, when the one who calls most is left aside.
    if (!byItself && !(several && lessOf(shared.before, shared.after, traffic))) return [];
    return [{ ...one, quiet: found.quiet, was, is: found.is }];
  }).toSorted((a, b) => Number(b.quiet) - Number(a.quiet) || b.was - b.is - (a.was - a.is));
}

/** A schedule: as many minutes between one time and the next, but for one more or less. */
function likeClock(minutes: readonly number[]) {
  const times = minutes.flatMap((n, i) => (n ? [i] : []));
  const between = times.slice(1).map((time, i) => time - times[i]!);
  return between.length > 1 && Math.max(...between) - Math.min(...between) <= 1;
}

function lessOf(before: readonly number[], after: readonly number[], traffic: number): { quiet: boolean; is: number } | null {
  if (before.filter(Boolean).length < MINUTES) return null;
  const was = mean(before);
  const settled = after.length > 3 * LAST_CALLS ? after.slice(LAST_CALLS) : after;
  const silent = sum(settled) ? 0 : after.length - (after.findLastIndex(Boolean) + 1);
  if (silent >= Math.max(SILENT, SILENCES * longestSilence(before)) && was * traffic * silent >= FEWEST) return { quiet: true, is: 0 };
  const now = mean(settled);
  const calm = quarters(before);
  const dropped = now > 0 && calm.length > 1 && was * traffic * settled.length >= DROPPED && now <= (was * traffic) / 2 && now < Math.min(...calm) * traffic;
  return dropped ? { quiet: false, is: now } : null;
}
