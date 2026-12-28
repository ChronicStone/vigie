import type { ChartSeries } from "./chart.tsx";
import css from "./chart.module.css";
import { Ground } from "./ground.tsx";
import type { Layout, SeriesProps } from "./marks.tsx";
import { runs, stepped, under, type Point } from "./path.ts";
import { toneStyle } from "./tone.ts";

/** How much more than most steps one has before it is dotted. */
const MORE = 1.4;
/** One among thousands still shows. */
const LEAST = 5;
/** The room of "1 error". */
const [WORDS, LINE] = [60, 12];

const seen = ([first, last]: readonly [number, number]) => Array.from({ length: Math.max(0, last - first + 1) }, (_, n) => first + n);
const dimmed = (shown: number | null, i: number) => (shown !== null && shown !== i ? "" : undefined);

/** All of it: a line over a plain ground, dotted where there is more than usual. */
export function Whole({ id, series, buckets, layout: { x, y, left, base }, shown, range }: SeriesProps) {
  // Where its parts are all of it their blocks say it, and a line around them would say it twice.
  const values = buckets.values[0]!.map((value, i) => (value && buckets.values.slice(1).reduce((sum, one) => sum + (one[i] ?? 0), 0) >= value ? 0 : value));
  const wide = x(buckets.size) - x(0);
  const at = (i: number) => x(buckets.origin + i * buckets.size);
  const steps = seen(range);
  const known = steps.flatMap((i) => values[i] ?? []).toSorted((a, b) => a - b);
  const usual = (known[known.length >> 1] ?? 0) * MORE;
  return (
    <g style={toneStyle(series[0]!.tone)} className={css.series} data-dim={dimmed(shown, 0)}>
      <Ground id={`${id}ground`} left={left} base={base} />
      {[false, true].map((part) => {
        const mine = steps.map((i): Point | null => (values[i] == null || buckets.partial[i] !== part ? null : [at(i), y(values[i])]));
        const drawn = runs(mine).map((run) => ({ run, path: stepped(run, wide) }));
        const dots = steps.filter((i, n) => mine[n] && values[i]! > usual).map((i) => `M${at(i)} ${base}V${y(values[i]!)}h${wide}V${base}z`).join("");
        // Nothing else came: the ground says it.
        return drawn.length > 0 && values.some(Boolean) && (
          <g key={String(part)} data-part={part ? "" : undefined}>
            <path className={css.wash} d={drawn.map(({ run, path }) => under(path, run[0]![0], run.at(-1)![0] + wide, base)).join("")} />
            {dots && <path fill={`url(#${id}ground)`} d={dots} />}
            <path className={css.line} d={drawn.map(({ path }) => path).join("")} />
          </g>
        );
      })}
    </g>
  );
}

/** The parts of it: blocks on the ground, one over the other. */
export function Blocks({ series, buckets, layout: { x, y, base }, shown, range }: Omit<SeriesProps, "id">) {
  const drawn = series.map(() => "");
  const edge = (i: number) => Math.round(x(buckets.origin + i * buckets.size));
  for (const i of seen(range)) {
    let foot = base;
    for (let one = series.length - 1; one > 0; one--) {
      const value = buckets.values[one]![i];
      if (!value) continue;
      const tall = Math.max(LEAST, Math.round(base - y(value)));
      drawn[one] += `M${edge(i)} ${foot}v-${tall}h${Math.max(2, edge(i + 1) - edge(i) - 1)}v${tall}z`;
      foot -= tall + 1;
    }
  }
  return series.map((one, i) => drawn[i] && <path key={one.id} style={toneStyle(one.tone)} className={`${css.series} ${css.solid}`} data-dim={dimmed(shown, i)} d={drawn[i]} />);
}

/** A part that came once is said where it came: "1 error", over what is drawn there. Where that has no room its block says it, and the header. */
export function Few({ series, buckets, layout: { said, x, y, left, right }, format, range }: { series: readonly ChartSeries[]; buckets: SeriesProps["buckets"]; layout: Layout; format: (value: number) => string; range: [number, number] }) {
  const steps = seen(range);
  const wide = x(buckets.size) - x(0);
  const at = (i: number) => x(buckets.origin + i * buckets.size);
  return series.map((one, i) => {
    const came = i === 0 ? [] : steps.filter((step) => buckets.values[i]![step]);
    if (came.length !== 1) return null;
    const own = Math.max(left, at(came[0]!));
    const [free] = [own, own + wide - WORDS]
      .filter((from) => from >= left && from + WORDS < right && !(said && from < said.to && from + WORDS > said.from))
      .map((from) => ({ isAfter: from === own, over: y(Math.max(...steps.filter((step) => at(step) < from + WORDS && at(step) + wide > from).map((step) => buckets.values[0]![step] ?? 0))) - 7 }))
      .toSorted((a, b) => b.over - a.over);
    if (!free || free.over < LINE) return null;
    return <text key={one.id} className={css.few} style={toneStyle(one.tone)} x={free.isAfter ? own : own + wide} y={free.over} textAnchor={free.isAfter ? "start" : "end"}>{`${format(buckets.values[i]![came[0]!]!)} ${one.label.toLowerCase()}`}</text>;
  });
}
