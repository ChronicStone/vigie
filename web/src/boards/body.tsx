import { useEffect, useMemo } from "react";
import type { Drawing, Drawn, Line, Meaning } from "@server/boards/draw.ts";
import type { Tile } from "../../../server/boards/board.ts";
import { useGo } from "@web/lib/go.tsx";
import { SqlRows } from "../shell/sql-rows.tsx";
import { AGAINST, AtRest, Chart, type ChartSeries, Empty, EmptyToCome, Heat, keepTime, lastTime } from "../kit/index.ts";
import { useChartGroup } from "../kit/chart/group.tsx";
import { saidOf } from "../question/drawn.tsx";
import { NOTHING, tickerOf, wholeOf, writerOf } from "../question/figures.ts";
import { tonesOf, useShades } from "../question/inks.tsx";
import css from "./board.module.css";
import { Ranked } from "./ranked.tsx";

const highest = (values: readonly (number | null)[]) => Math.max(0, ...values.map((value) => value ?? 0));

/** Where most moments have no value, several of them make one point: a line in pieces says nothing. */
function joined(lines: readonly Line[], step: number): { lines: readonly Line[]; step: number } {
  const holes = (by: number) => {
    const has = lines.map(({ values }) => Array.from({ length: Math.ceil(values.length / by) }, (_, i) => values.slice(i * by, (i + 1) * by).some((value) => value !== null)));
    // Where no line has a value, nothing arrived: longer steps would not fill it.
    const heard = has[0]!.map((_, i) => has.some((line) => line[i]));
    const known = has.flatMap((line) => line.filter((_, i) => heard[i] && i >= line.indexOf(true) && i <= line.lastIndexOf(true)));
    return known.filter((one) => !one).length / Math.max(1, known.length);
  };
  const by = [1, 2, 3, 4, 6].find((each) => holes(each) < 0.02) ?? 6;
  const mean = (values: readonly (number | null)[]) => { const known = values.filter((value) => value !== null); return known.length ? known.reduce((sum, value) => sum + value, 0) / known.length : null; };
  return by === 1 ? { lines, step } : { step: step * by, lines: lines.map((line) => ({ ...line, values: Array.from({ length: Math.ceil(line.values.length / by) }, (_, i) => mean(line.values.slice(i * by, (i + 1) * by))) })) };
}

type Room = { /** How wide it is. */ w: number; /** Without its figures in the header: something else is there. */ quiet?: boolean };
/** What one chart draws, whatever asked for it. It fills the height it is given. */
export function Body({ tile, drawn: { drawing, means: all, by }, w, quiet = false, still = false }: Room & { tile: Tile; drawn: Drawn; /** A copy: nothing in it leads elsewhere. */ still?: boolean }) {
  const means = saidOf(tile.title, all);
  const isWrong = drawing.is === "wrong";
  useEffect(() => { if (wasWrong(tile) !== isWrong) keepTime(wrongOf(tile), isWrong); }, [tile, isWrong]);
  switch (drawing.is) {
    case "lines": return <Lines {...{ tile, drawing, means, quiet }} />;
    case "list": return <Ranked {...{ tile, rows: drawing.rows, means, by, w, still }} />;
    case "spread": return <Heat {...drawing} title={tile.title} quiet={quiet} format={writerOf(means)} formatTick={tickerOf(means)} />;
    case "rows": return <Found {...{ tile, drawing, still }} />;
    case "number": return null;
    case "wrong": return <Empty>{drawing.says}</Empty>;
    default: return <AtRest says={NOTHING[drawing.because]}><Shape {...{ tile, w, quiet }} /></AtRest>;
  }
}

const wrongOf = ({ id }: Tile) => `chart wrong ${id}`;
const wasWrong = (tile: Tile) => lastTime<boolean>(wrongOf(tile)) ?? false;
/** Its wait: the same drawing without what it says, or a line of words where its question was refused the last time. */
export const BodyToCome = (of: Room & { tile: Tile }) => (wasWrong(of.tile) ? <EmptyToCome /> : <Shape {...of} />);
/** The lines it had the last time are known by its id. With nothing in the period it stays so, at rest. */
function Shape({ tile, w, quiet }: Room & { tile: Tile }) {
  const last = lastTime<LineToCome[]>(linesOf(tile));
  const lines = last?.length ? last : [{ label: "", tone: 1 as const }];
  if (tile.as === "top" || tile.as === "table") return <Ranked tile={tile} w={w} />;
  if (tile.as === "spread") return <Heat waiting title={tile.title} quiet={quiet} />;
  return <div className={css.fill}><Chart waiting title={tile.title} quiet={quiet} height={60} kind={tile.as === "lines" || tile.as === "number" ? "line" : lines.length > 1 ? "bars" : "count"} series={lines.map((line, i) => ({ ...line, id: String(i) }))} /></div>;
}
/** A line keeps the colour it was drawn in, from its wait to its answer. */
type LineToCome = Pick<ChartSeries, "label" | "tone" | "sum">;
const linesOf = ({ id }: Tile) => `chart lines ${id}`;

function Lines({ tile, drawing: { start, step: each, adds, whole, lines: told, before }, means, quiet }: { tile: Tile; drawing: Extract<Drawing, { is: "lines" }>; means: Meaning; quiet: boolean }) {
  const { lines, step } = useMemo(() => (!adds && told.length > 1 ? joined(told, each) : { lines: told, step: each }), [adds, told, each]);
  const { to } = useChartGroup().clock.frame;
  const [begin, end] = to;
  const shades = useShades();
  const series = useMemo(() => {
    // A step that is not whole, at either end, would look like a fall.
    const cut = adds && !whole && lines.length > 1 && tile.as !== "bars" && tile.as !== "area";
    const full = (values: Line["values"]) => (cut ? values.map((value, i) => (start + i * step < begin || start + (i + 1) * step > end ? null : value)) : values);
    const [all, ...parts] = lines;
    const covered = whole && all!.values.every((value, i) => Math.abs((value ?? 0) - parts.reduce((sum, { values }) => sum + (values[i] ?? 0), 0)) < 1e-6 * Math.abs(value ?? 0) + 1e-9);
    const own = lines.filter(({ bad }, i) => !bad && !(whole && i === 0));
    const tones = lines.length === 1 ? [1 as const] : tonesOf(own, shades, whole && !covered ? 1 : undefined, lastTime<LineToCome[]>(linesOf(tile)));
    return lines.map((line, i) => {
      const { id, label, values, bad, old, whole: level } = line;
      const newest = !whole && !old && lines.some((one) => one.old);
      return { id, label: label || tile.title, values: full(values), whole: level ?? (adds ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0) : undefined), fill: lines.length === 1 || tile.as === "area" || newest, ...(covered && i === 0 && { sum: true }), tone: bad ? ("bad" as const) : whole && i === 0 ? 1 : tones[own.indexOf(line)]! };
    });
  }, [lines, whole, tile, adds, start, step, begin, end, shades]);
  const drawn = JSON.stringify(series.map(({ label, tone, sum }): LineToCome => ({ label, tone, ...(sum && { sum }) })));
  useEffect(() => keepTime(linesOf(tile), JSON.parse(drawn)), [tile, drawn]);
  const [write, tick] = useMemo(() => [writerOf(means), tickerOf(means)], [means]);
  const peaks = lines.map(({ values }) => highest(values)).filter(Boolean);
  const limit = "limit" in tile && tile.limit !== undefined ? tile.limit : undefined;
  // Of one thing alone the bars stand side by side as one shape, and there is no part to tell from another.
  const kind = adds && (tile.as === "area" || (tile.as === "bars" && lines.length === 1)) ? "count" : tile.as === "bars" || whole ? "bars" : lines.length > 1 ? "line" : adds ? "count" : "steps";
  return (
    <div className={css.fill}>
      <Chart
        title={tile.title} quiet={quiet} kind={kind} combine={adds ? "sum" : "mean"} start={start} step={step} series={series} height={60}
        format={write} formatTick={tick}
        max={wholeOf(means, Math.max(...peaks, highest(before ?? []), limit ?? 0))}
        tens={means.kind === "duration" && limit === undefined && peaks.length > 1 && Math.max(...peaks) > 12 * Math.min(...peaks)}
        before={before && "against" in tile && tile.against ? { name: AGAINST[tile.against], values: before } : undefined}
        limit={limit === undefined ? undefined : { value: limit, label: `Limit ${write(limit)}` }}
      />
    </div>
  );
}

function Found({ tile, drawing: { rows, columns }, still }: { tile: Tile; drawing: Extract<Drawing, { is: "rows" }>; still: boolean }) {
  const go = useGo();
  return <div className={css.scroll} data-scrolls=""><div><SqlRows title={tile.title} rows={rows} columns={columns} onTrace={still ? undefined : (trace) => go(`/traces/${trace}`)} /></div></div>;
}
