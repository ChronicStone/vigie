import type { Shared } from "@server/api/snapshot-pages.ts";
import { boardOf, type InRow } from "../../../server/boards/board.ts";
import { FIRST, type StillCharts, stillPlan, StillSheet, ToCome } from "../boards/sheet.tsx";
import { StillIssue } from "../issues/still.tsx";
import { Block, Chart, ChartGroup, Empty, Hole, ObjectHeader, Sheet, usePlan, type ChartSeries } from "../kit/index.ts";
import { StillTrace } from "../traces/still.tsx";

type Of<K extends Shared["kind"]> = Extract<Shared, { kind: K }>["content"];
type Span = readonly [from: number, to: number];

/** What someone else opens: the page as it was, to read. Nothing in it asks the server for more, and nothing can be changed. Until it is here, the drawing of the last kind that was opened. */
export const Frozen = (props: { page: Shared; title: string; span: Span } | { page?: undefined; title?: undefined; span?: undefined }) => <ChartGroup period={props.span ?? NEVER}><Drawn {...props} /></ChartGroup>;
const NEVER: Span = [0, 1];

function Drawn({ page, title, span }: { page?: Shared; title?: string; span?: Span }) {
  const board = page?.kind === "dashboard" ? stillOf(page.content) : undefined;
  const plan = usePlan<Pick<Shared, "kind">>("shared", page && { kind: page.kind }, { kind: "issue" });
  const sheet = usePlan("shared sheet", board && stillPlan(board), FIRST);
  switch (plan.kind) {
    case "trace": return <StillTrace trace={page?.kind === "trace" ? page.content : undefined} />;
    case "chart": return <><ObjectHeader kind="chart" name={title} />{page?.kind === "chart" ? <Graph title={title!} content={page.content} span={span!} /> : <Sheet><Block span={12} kind="chart" title={<Hole w={112} />}><Chart title="Chart" height={260} waiting series={ONE} /></Block></Sheet>}</>;
    case "dashboard": return <><ObjectHeader kind="boards" name={title} />{board ? <StillSheet {...board} /> : <ToCome plan={sheet} still />}</>;
    default: return <StillIssue content={page?.kind === "issue" ? page.content : undefined} period={span ?? NEVER} />;
  }
}
const ONE = [{ id: "one", label: "", tone: 1 }] as const;

type InRows = { rows: { height?: number; charts: { tile: InRow; drawn: StillCharts["charts"][number]["drawn"] }[] }[] };
/** A copy made before boards were sheets has rows, and lasts until its end. */
const stillOf = (content: StillCharts | InRows): StillCharts =>
  "sheet" in content ? content : { sheet: boardOf(content.rows.map(({ height, charts }) => ({ height, tiles: charts.map(({ tile }) => tile) }))).sheet, charts: content.rows.flatMap(({ charts }) => charts) };

function Graph({ title, content: { metric, points, step, chart }, span }: { title: string; content: Of<"chart">; span: Span }) {
  if (chart) return <StillSheet sheet={[{ id: "one", h: 420, node: chart.tile.id }]} charts={[chart]} />;
  return <Sheet><Block span={12} kind="chart" title={title} meta={metric?.agg}><Lines title={title} rows={points} step={step} span={span} /></Block></Sheet>;
}

const TONES = [1, 2, 3, 4] as const;
/** Points as they were stored, one line for each series. The four that hold the most: more cannot be told apart. */
function Lines({ title, rows, step, span: [from, to] }: { title: string; rows: readonly { t: number; series: string; v: number }[]; step: number; span: Span }) {
  if (!rows.length) return <Empty>Nothing was recorded in this period</Empty>;
  const start = Math.floor(from / step) * step;
  const size = Math.floor((to - start) / step) + 1;
  const lines = new Map<string, (number | null)[]>();
  for (const { t, series, v } of rows) {
    if (!lines.has(series)) lines.set(series, Array<number | null>(size).fill(null));
    const slot = Math.round((t - start) / step);
    if (slot >= 0 && slot < size) lines.get(series)![slot] = v;
  }
  const held = (values: readonly (number | null)[]) => values.reduce<number>((sum, value) => sum + Math.abs(value ?? 0), 0);
  const series = [...lines].toSorted(([, a], [, b]) => held(b) - held(a)).slice(0, TONES.length).map(([id, values], i): ChartSeries => ({ id: id || "all", label: id || title, tone: /^(errors?|failed)$/.test(id) ? "bad" : TONES[i]!, values, fill: lines.size === 1 }));
  return <ChartGroup period={[start, to]}><Chart title={title} start={start} step={step} height={260} series={series} /></ChartGroup>;
}
