import type { IssuePage } from "@server/api/issues.ts";
import { useScope } from "@web/lib/scope.ts";
import { Block, Chart, ChartGroup, type Span } from "../kit/index.ts";
import { shortRelease } from "../../../server/lib/short-release.ts";

const [MINUTE, HOUR, DAY] = [60_000, 3_600_000, 86_400_000];
/** What one bar covers: said in the title, so it is chosen by the period and never by the room there is. */
export function barOf(period: number) {
  if (period > 3 * DAY) return { per: "day", size: DAY };
  if (period > 8 * HOUR) return { per: "hour", size: HOUR };
  if (period > 2 * HOUR) return { per: "10 min", size: 10 * MINUTE };
  return period > 20 * MINUTE ? { per: "5 min", size: 5 * MINUTE } : { per: "minute", size: MINUTE };
}
/** Where the hour or the day of this moment begins, here where it is read. */
const beginOf = (time: number, size: number) => (size === DAY ? new Date(time).setHours(0, 0, 0, 0) : Math.floor(time / size) * size);

/** One value for each bar, from the first to the last of the period. */
export function barsOf({ start, step, series, hours }: Pick<IssuePage, "start" | "step" | "series" | "hours">, from: number, to: number, size: number) {
  const first = beginOf(from, size);
  const values = Array<number>(Math.round((beginOf(to, size) - first) / size) + 1).fill(0);
  const add = (time: number, n: number) => { const at = Math.round((beginOf(time, size) - first) / size); if (at >= 0 && at < values.length) values[at]! += n; };
  if (size >= HOUR) for (const { t, n } of hours) add(t, n);
  else series.errors.forEach((n, i) => add(start + i * step, n));
  return { start: first, values };
}

/** In the period on screen. */
export function OverTime({ issue }: { issue: IssuePage | undefined }) {
  const { from, to } = useScope();
  return <ErrorsOver issue={issue} period={[from, to]} />;
}
/** When it happened, with the releases that came in between. */
export function ErrorsOver({ issue, period: [from, to], span, height = 150 }: { issue: Pick<IssuePage, "start" | "step" | "series" | "hours" | "releases"> | undefined; period: readonly [from: number, to: number]; span?: Span; height?: number }) {
  const { per, size } = barOf(to - from);
  const drawn = { title: "Errors", kind: "count", every: size, height, names: "all", quiet: true } as const;
  const line = { id: "errors", label: "Errors", tone: 1 } as const;
  const { start, values } = issue ? barsOf(issue, from, to, size) : { start: from, values: [] };
  return (
    <Block span={span} kind="issue" title={`Errors per ${per}`}>
      <ChartGroup period={issue ? [start, start + values.length * size] : [from, to]} events={issue?.releases.filter(({ at }) => at >= from).toSorted((a, b) => a.at - b.at).map(({ version, at }) => ({ at, label: shortRelease(version) }))}>
        <Chart {...drawn} {...(issue ? { start, step: size, series: [{ ...line, values }] } : { waiting: true, series: [line] })} />
      </ChartGroup>
    </Block>
  );
}
