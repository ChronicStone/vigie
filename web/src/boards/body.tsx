import { useEffect, useMemo } from "react";
import type { Drawing, Drawn, Line, Meaning } from "@server/boards/draw.ts";
import type { Tile } from "../../../server/boards/board.ts";
import { asBefore } from "../../../server/boards/names.ts";
import { useGo } from "@web/lib/go.tsx";
import { SqlRows } from "../shell/sql-rows.tsx";
import { AGAINST, Chart, Empty, EmptyToCome, Heat, type Kind, keepTime, lastTime } from "../kit/index.ts";
import { useChartGroup } from "../kit/chart/group.tsx";
import { saidOf } from "../question/drawn.tsx";
import { NOTHING, tickerOf, wholeOf, writerOf } from "../question/figures.ts";
import { tonesOf, useShades } from "../question/inks.tsx";
import css from "./board.module.css";
import { Ranked } from "./ranked.tsx";

/** What a chart reads, by the shape of its icon. */
const KINDS: Record<string, Kind> = { route: "service", job: "queue", call: "provider", page: "browser", click: "browser", pages: "browser", clicks: "browser", span: "traces", flow: "steps" };
const READS: Record<string, Kind> = { requests: "service", tasks: "queue", calls: "provider", statements: "database", modelCalls: "agent", logs: "logs" };
export function kindOf(tile: Tile): Kind {
  if ("sql" in tile) return /\bspans\b|otel_traces/i.test(tile.sql) ? "traces" : /\bmetrics?\b/i.test(tile.sql) ? "chart" : "logs";
  const { from } = asBefore(tile.ask);
  const is = from.startsWith("all:") ? from.slice(4) : from.slice(0, Math.max(0, from.indexOf(":")));
  return READS[from] ?? KINDS[is] ?? (from.startsWith("metric:") ? (/^metric:(db|postgres|mysql|redis)/.test(from) ? "database" : /queue|waiting/.test(from) ? "queue" : "chart") : from.startsWith("made:") ? "chart" : from.startsWith("probe:") ? "clock" : "steps");
}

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
  const isNothing = drawing.is === "nothing" || drawing.is === "wrong";
  useEffect(() => { if (isNothing || lastTime<string[]>(linesOf(tile))?.length === 0) keepTime(linesOf(tile), isNothing ? [] : [""]); }, [tile, isNothing]);
  switch (drawing.is) {
    case "lines": return <Lines {...{ tile, drawing, means, quiet }} />;
    case "list": return <Ranked {...{ tile, rows: drawing.rows, means, by, w, still }} />;
    case "spread": return <Heat {...drawing} title={tile.title} quiet={quiet} format={writerOf(means)} formatTick={tickerOf(means)} />;
    case "rows": return <Found {...{ tile, drawing, still }} />;
    case "number": return null;
    case "wrong": return <Empty>{drawing.says}</Empty>;
    default: return <Empty>{NOTHING[drawing.because]}</Empty>;
  }
}

/** Its wait: the same drawing without what it says. The lines it had the last time are known by its id, and none is a chart that had nothing. */
export function BodyToCome({ tile, w, quiet }: Room & { tile: Tile }) {
  const lines = lastTime<string[]>(linesOf(tile)) ?? [""];
  if (lines.length === 0) return <EmptyToCome />;
  if (tile.as === "top" || tile.as === "table") return <Ranked tile={tile} w={w} />;
  if (tile.as === "spread") return <Heat waiting title={tile.title} quiet={quiet} />;
  return <div className={css.fill}><Chart waiting title={tile.title} quiet={quiet} height={60} kind={tile.as === "lines" || tile.as === "number" ? "line" : "bars"} series={lines.map((label, i) => ({ id: String(i), label, tone: 1 as const }))} /></div>;
}
const linesOf = ({ id }: Tile) => `chart names ${id}`;

function Lines({ tile, drawing: { start, step: each, adds, whole, lines: told, before }, means, quiet }: { tile: Tile; drawing: Extract<Drawing, { is: "lines" }>; means: Meaning; quiet: boolean }) {
  const { lines, step } = useMemo(() => (!adds && told.length > 1 ? joined(told, each) : { lines: told, step: each }), [adds, told, each]);
  const { to } = useChartGroup().clock.frame;
  const [begin, end] = to;
  const shades = useShades();
  const names = JSON.stringify(lines.map(({ label }) => label));
  useEffect(() => keepTime(linesOf(tile), JSON.parse(names)), [tile, names]);
  const series = useMemo(() => {
    // A step that is not whole, at either end, would look like a fall.
    const cut = adds && !whole && lines.length > 1 && tile.as !== "bars" && tile.as !== "area";
    const full = (values: Line["values"]) => (cut ? values.map((value, i) => (start + i * step < begin || start + (i + 1) * step > end ? null : value)) : values);
    const [all, ...parts] = lines;
    const covered = whole && all!.values.every((value, i) => Math.abs((value ?? 0) - parts.reduce((sum, { values }) => sum + (values[i] ?? 0), 0)) < 1e-6 * Math.abs(value ?? 0) + 1e-9);
    const own = lines.filter(({ bad }, i) => !bad && !(whole && i === 0));
    const tones = lines.length === 1 ? [1 as const] : tonesOf(own, shades, whole && !covered ? 1 : undefined);
    return lines.map((line, i) => {
      const { id, label, values, bad, old, whole: level } = line;
      const newest = !whole && !old && lines.some((one) => one.old);
      return { id, label: label || tile.title, values: full(values), whole: level ?? (adds ? values.reduce<number>((sum, value) => sum + (value ?? 0), 0) : undefined), fill: lines.length === 1 || tile.as === "area" || newest, ...(covered && i === 0 && { sum: true }), tone: bad ? ("bad" as const) : whole && i === 0 ? 1 : tones[own.indexOf(line)]! };
    });
  }, [lines, whole, tile.title, tile.as, adds, start, step, begin, end, shades]);
  const [write, tick] = useMemo(() => [writerOf(means), tickerOf(means)], [means]);
  const peaks = lines.map(({ values }) => highest(values)).filter(Boolean);
  const limit = "limit" in tile && tile.limit !== undefined ? tile.limit : undefined;
  const kind = tile.as === "area" && adds ? "count" : tile.as === "bars" || whole ? "bars" : lines.length > 1 ? "line" : adds ? "count" : "steps";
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
