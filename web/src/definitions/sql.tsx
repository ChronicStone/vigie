import { queryOptions, useQueries, useQuery } from "@tanstack/react-query";
import { type ReactElement } from "react";
import type { Widget } from "@sdk";
import { runWidgetFn } from "@web/fns/explore.ts";
import { lastOf } from "@web/lib/api.ts";
import { fms, num } from "@web/lib/format.ts";
import { useScope } from "@web/lib/scope.ts";
import { useGo } from "@web/shell/go.tsx";
import { Answer, Block, Chart, ChartGroup, Figures, type Figure, type FigureToCome } from "../kit/index.ts";
import type { ChartSeries, Tone } from "../kit/chart/chart.tsx";
import { isNumber, type Row, SqlRows } from "../shell/sql-rows.tsx";
import { useShades } from "../question/inks.tsx";
import css from "./definitions.module.css";
import { spoken } from "./order.ts";
import { Groups, HIGH, Kept, None, ToCome } from "./shape.tsx";
import { written } from "@web/lib/write.ts";

type Span = 3 | 4 | 6 | 12;

/** What the SQL of a person answers, asked once for the panel, the list and the editor. */
const answerTo = (sql: string, { params, live }: Pick<ReturnType<typeof useScope>, "params" | "live">) =>
  queryOptions({ queryKey: ["widget", sql, params], queryFn: async () => { const { rows, columns } = await runWidgetFn({ data: { ...params, sql } }); return { rows: rows as Row[], columns: columns.map(({ name }) => name) }; }, staleTime: 15_000, refetchInterval: live ? 5000 : false });
export const useSql = (sql: string, enabled = true) => { const question = answerTo(sql, useScope()); return useQuery({ ...question, enabled, placeholderData: lastOf(question.queryKey) }); };

const writer = ({ format, unit }: Pick<Widget, "format" | "unit">) => (value: number) => (format === "ms" ? fms(value) : format === "percent" ? written(value, { unit: "%" }) : unit ? `${num(value)} ${unit}` : num(value));
/** A series named for trouble is red, wherever it is in the question. */
const isTrouble = (name: string) => /^(errors?|failed|failures?|bad|5xx)$/i.test(name);

/** Moments nobody counted are zeros for what is counted, and nothing for what is measured. */
export function seriesOf(rows: readonly Row[], columns: readonly string[], [from, to]: readonly [number, number], counted: boolean, shades: (names: readonly string[]) => Tone[]): { start: number; step: number; series: ChartSeries[] } | null {
  const times = [...new Set(rows.map((row) => Number(row.t)))].toSorted((a, b) => a - b);
  if (!times.length) return null;
  const gaps = times.slice(1).map((time, i) => time - times[i]!);
  const step = Math.max(1000, gaps.length ? Math.min(...gaps) : (to - from) / 60);
  const start = times[0]! - Math.max(0, Math.floor((times[0]! - from) / step)) * step;
  const length = Math.max(1, Math.min(2000, Math.floor((Math.max(to, times.at(-1)!) - start) / step) + 1));
  const at = new Map(rows.map((row) => [Math.round((Number(row.t) - start) / step), row]));
  const names = columns.filter((name) => name !== "t" && rows.some((row) => isNumber(row[name])));
  const tones = shades(names.filter((name) => !isTrouble(name)));
  return { start, step, series: names.slice(0, 8).map((name) => ({ id: name, label: spoken(name), tone: isTrouble(name) ? "bad" : tones.shift()!, fill: names.length === 1, values: Array.from({ length }, (_, i) => { const value = at.get(i)?.[name]; return isNumber(value) ? Number(value) : counted ? 0 : null; }) })) };
}

/** One widget of a dashboard written in SQL. */
export function SqlPanel({ widget, span = 6, tools }: { widget: Widget; span?: Span; /** Beside its title. */ tools?: ReactElement }) {
  const asked = useSql(widget.sql);
  const chart = widget.type === "series" || widget.type === "bars" || widget.type === "lines" || widget.type === "sparkline";
  return (
    <Block span={span} kind="chart" title={widget.title} link={tools}>
      <Answer of={asked} waiting={<ToCome title={widget.title} isChart={chart} />}>{(answer) => <Drawing widget={widget} isChart={chart} {...answer} />}</Answer>
    </Block>
  );
}

function Drawing({ widget, isChart, rows, columns }: { widget: Widget; isChart: boolean; rows: Row[]; columns: string[] }) {
  const { from, to } = useScope();
  const go = useGo();
  const shades = useShades();
  const format = writer(widget);
  const { title } = widget;
  if (!rows.length) return <None title={title} isChart={isChart}>None in this period</None>;
  if (widget.type === "stat") return <><Kept title={title} as={{ is: "one" }} /><Figures label={title} figures={[{ id: "one", label: title, value: format(Number(Object.values(rows[0]!)[0] ?? 0)) }]} /></>;
  if (columns.includes("t") && !["table", "list", "events"].includes(widget.type)) {
    const counted = widget.type === "series" || widget.type === "bars";
    const drawn = seriesOf(rows, columns, [from, to], counted, shades);
    if (!drawn?.series.length) return <None title={title} isChart={isChart}>None in this period</None>;
    return <ChartGroup period={[from, to]} now={to}><Kept title={title} as={{ is: "chart", kind: counted ? "bars" : "line", names: drawn.series.map(({ label }) => label) }} /><Chart title={title} kind={counted ? "bars" : "line"} start={drawn.start} step={drawn.step} series={drawn.series} height={HIGH} format={format} /></ChartGroup>;
  }
  if (widget.type === "pie" || widget.type === "list") {
    const [name = "", value = ""] = [columns.find((each) => !rows.every((row) => isNumber(row[each]))) ?? columns[0], columns.find((each) => rows.every((row) => isNumber(row[each])))];
    const top = Math.max(...rows.map((row) => Number(row[value])), 0);
    return <><Kept title={title} as={{ is: "groups" }} /><Groups title={title} rows={rows.map((row, i) => ({ id: String(i), name: String(row[name] ?? ""), value: format(Number(row[value])), part: top ? Number(row[value]) / top : 0 }))} /></>;
  }
  return <><Kept title={title} as={{ is: "rows" }} /><SqlRows title={title} rows={rows} columns={columns} onTrace={(trace) => go(`/traces/${trace}`)} /></>;
}

/** A block of a page that is not read yet. */
export const PanelToCome = ({ title, isChart, span }: { title: string; isChart: boolean; span: Span }) => <Block span={span} kind="chart" title={title}><ToCome title={title} isChart={isChart} /></Block>;

/** Numbers that follow each other, in ruled cells. */
export function SqlFigures({ widgets }: { widgets: readonly Widget[] }) {
  const scope = useScope();
  const asked = useQueries({ queries: widgets.map(({ sql }) => answerTo(sql, scope)) });
  const figures = widgets.map((widget, i): Figure | FigureToCome => {
    const { data, error } = asked[i]!;
    if (!data && !error) return { id: String(i), label: widget.title };
    const value = Number(Object.values(data?.rows[0] ?? {})[0] ?? 0);
    return { id: String(i), label: widget.title, value: error ? "–" : writer(widget)(value), tone: widget.tone === "error" && value > 0 ? "bad" : undefined };
  });
  return <div className={css.wide}><Figures label="Figures" figures={figures} /></div>;
}
export const FiguresToCome = ({ names }: { names: readonly string[] }) => <div className={css.wide}><Figures waiting label="Figures" figures={names.map((label, i) => ({ id: String(i), label }))} /></div>;
