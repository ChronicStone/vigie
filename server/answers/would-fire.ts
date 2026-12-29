/** One value every `step` ms from `start`. null: nothing was measured. */
export type Measured = { start: number; step: number; values: readonly (number | null)[]; /** Events came, and never this many in one window: the alert waits for them before it judges. */ few?: number };
export type Line = { at: number; /** It fires under the line, not over it. */ under?: boolean; /** How long it must stay there first, in ms. */ hold?: number };
export type Firing = { from: number; /** null: it is still there. */ to: number | null; /** The value furthest past the line. */ top: number };

/**
 * When an alert would have fired with this line. The same walk as the evaluator, one value for each window: past the line for
 * `hold` it fires, back under it stops. A hole says nothing: it neither starts nor ends anything.
 */
export function wouldFire({ start, step, values }: Measured, { at, under = false, hold = 0 }: Line): Firing[] {
  const fired: Firing[] = [];
  let since: number | null = null;
  let top = 0;
  let last = start;
  const close = (to: number | null) => {
    if (since !== null && (to ?? last + step) - since >= Math.max(hold, 1)) fired.push({ from: since, to, top });
    since = null;
  };
  values.forEach((value, i) => {
    if (value === null) return;
    const time = start + i * step;
    if (under ? value < at : value > at) {
      top = since === null ? value : under ? Math.min(top, value) : Math.max(top, value);
      since ??= time;
      last = time;
    } else close(time);
  });
  close(null);
  return fired;
}

/** The days it came closest to firing, one moment of each, the closest first. A day at rest is not one. */
export function closest({ start, step, values }: Measured, { under = false, most = 5 }: { under?: boolean; most?: number } = {}): Firing[] {
  const days = new Map<number, Firing>();
  values.forEach((value, i) => {
    if (value === null || (!under && value <= 0)) return;
    const from = start + i * step;
    const day = new Date(from).setHours(0, 0, 0, 0);
    const best = days.get(day);
    if (!best || (under ? value < best.top : value > best.top)) days.set(day, { from, to: from + step, top: value });
  });
  return [...days.values()].toSorted((a, b) => (under ? a.top - b.top : b.top - a.top) || b.from - a.from).slice(0, most);
}

const HOUR = 3_600_000;
/** At this speed, a month of what may fail is gone in two days. */
export const TOO_FAST = 14.4;
/** What a share to keep is made of, hour by hour from `start`: it is read once, and the page moves what is kept over it. The first `window` of it is only there for the hours after. */
export type Hourly = { start: number; /** Over how long it is kept. */ window: number; /** How much of the end of it is drawn. */ shown: number; counted: readonly number[]; failed: readonly number[] };
/** How much failed over the length it is kept, at each hour that is drawn, in percent. */
export function failedOver({ start, window, shown, counted, failed }: Hourly): Measured {
  const [length, first] = [Math.round(window / HOUR), Math.max(0, counted.length - Math.ceil(shown / HOUR))];
  const values: (number | null)[] = [];
  let [all, bad] = [0, 0];
  counted.forEach((n, i) => {
    all += n - (counted[i - length] ?? 0);
    bad += failed[i]! - (failed[i - length] ?? 0);
    if (i >= first) values.push(all > 0 ? Math.max(0, bad / all) * 100 : null);
  });
  return { start: start + first * HOUR, step: HOUR, values };
}
/** When it would have spoken: more failed than may over the whole of it, or one hour went so fast that it would soon. `top`: the hour when the most failed, in percent. */
export function spoke(hourly: Hourly, keep: number): Firing[] {
  const { start, step, values } = failedOver(hourly);
  const may = Math.max(100 - keep, 0.0001);
  const first = hourly.counted.length - values.length;
  const hours = values.map((_, i) => { const n = hourly.counted[first + i]!; return n ? (hourly.failed[first + i]! / n) * 100 : null; });
  const past = values.map((value, i) => (value === null ? null : Math.max(value / may, hourly.window > 24 * HOUR ? (hours[i] ?? 0) / may / TOO_FAST : 0)));
  const end = start + values.length * step;
  return wouldFire({ start, step, values: past }, { at: 1 }).map(({ from, to }) => ({ from, to, top: Math.max(0, ...hours.slice((from - start) / step, ((to ?? end) - start) / step).map((value) => value ?? 0)) }));
}

export type Hours = { from: number; to: number };
const DAY = 24 * 60;
const WIDEST = 180;
const FEWEST = 3;

/**
 * The hours of the day worth staying quiet: when an alert nobody acts on fires at the same hour nearly each time, that is a
 * habit of the shop, like a nightly import. Minutes since midnight, rounded out to the quarter. Three hours at most.
 */
export function quietSuggestion(minutes: readonly number[]): (Hours & { covers: number }) | null {
  if (minutes.length < FEWEST) return null;
  const sorted = minutes.toSorted((a, b) => a - b);
  const wanted = Math.ceil(minutes.length * 0.8);
  let best: { from: number; length: number } | null = null;
  for (let i = 0; i < sorted.length; i++) {
    const end = i + wanted - 1;
    const length = sorted[end % sorted.length]! + (end >= sorted.length ? DAY : 0) - sorted[i]!;
    if (length <= WIDEST && (!best || length < best.length)) best = { from: sorted[i]!, length };
  }
  if (!best) return null;
  const from = Math.floor((best.from - 5) / 15) * 15;
  const to = Math.ceil((best.from + best.length + 10) / 15) * 15;
  const inside = (minute: number) => [minute, minute + DAY].some((at) => at >= from && at < to);
  return { from: (from + DAY) % DAY, to: to % DAY, covers: minutes.filter(inside).length };
}
