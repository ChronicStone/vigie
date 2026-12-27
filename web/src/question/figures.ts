import type { Line } from "@server/api/explore.ts";
import type { Shown } from "@server/definitions/shown.ts";
import * as say from "@web/lib/say.ts";
import { written } from "@web/lib/write.ts";
import type { ChartSeries } from "../kit/index.ts";

type Means = Pick<Shown, "kind" | "unit" | "currency">;
export const PER = { minute: 60_000, hour: 3_600_000, day: 86_400_000 };

export const EACH = { minute: "a minute", hour: "an hour", day: "a day" };

/** Why a question has no answer, on a chart, in Explore and on a page of the definitions. */
export const NOTHING = { silent: "No data", "nothing matched": "None in this period", "not recorded": "Not recorded", "nothing to divide by": "Nothing to divide by", gone: "No longer sent" } as const;

export const writerOf = (means: Means) => (value: number | null) => written(value, means);
/** A number of the axis, as short as it goes: "1 s", "12K". */
export const tickerOf = ({ kind, unit, currency }: Means) => (value: number) => (kind === "duration" ? say.length(value) : kind === "money" && currency ? say.money(value, currency, "short") : say.figure(value, unit === "%" ? unit : "", "short"));
/** A share that comes near the whole is drawn against the whole. One thing in percent of another can pass 100, and is then drawn as it is. */
export const wholeOf = ({ unit }: Means, highest: number) => (unit === "%" && highest > 60 && highest <= 100 ? 100 : undefined);

/** One shade for each line, in order: strong, pale, deep, slate. Grey is another day. */
const TONES = [1, 4, 2, 5, 6, 7, 8] as const;
/** What another has replaced: there to be compared with, and quiet. */
export const QUIET = [3, 7, 5, 8] as const;
export type Drawn = { line: Line; tone: ChartSeries["tone"]; off: boolean };
export function drawnOf(lines: readonly Line[], off: ReadonlySet<string>): Drawn[] {
  let [next, before] = [0, 0];
  return lines.map((line) => ({ line, tone: line.trouble ? "bad" : line.old ? QUIET[before++ % QUIET.length]! : TONES[next++ % TONES.length]!, off: off.has(line.id) }));
}
export const inkOf = (tone: ChartSeries["tone"]) => (tone === "bad" ? "var(--k-bad)" : `var(--k-data-${tone})`);

/** Lines of very different sizes, such as a page and a report: on one plain axis, the small ones would be flat. */
export function needTens(means: Means, drawn: readonly Drawn[]): boolean {
  if (means.kind !== "duration") return false;
  const peaks = drawn.flatMap(({ line, off }) => (off || !line.high?.value ? [] : [line.high.value]));
  return peaks.length > 1 && Math.max(...peaks) > 12 * Math.min(...peaks);
}

/** "+105%", "New", "×12", "same". */
export const changed = (change: Line["change"]) => (change === "new" ? "New" : (say.change(change) ?? "–"));
/** Worth a look. */
export const isFar = (change: Line["change"]) => change === "new" || (change !== null && Math.abs(change) > 0.4);

/** A limit a person would write: a little over what they do nearly all of the time, so that it stays quiet on an ordinary day. */
export function limitFor(lines: readonly Line[]): number {
  const length = Math.max(0, ...lines.map(({ values }) => values.length));
  const highest = Array.from({ length }, (_, i) => Math.max(0, ...lines.map(({ values }) => values[i] ?? 0))).toSorted((a, b) => a - b);
  const reach = (highest[Math.floor(highest.length * 0.98) - 1] ?? 0) * 1.1 || 10;
  const power = 10 ** Math.floor(Math.log10(reach));
  return Number((Math.ceil((reach / power) * 2) / 2 * power).toPrecision(3));
}
