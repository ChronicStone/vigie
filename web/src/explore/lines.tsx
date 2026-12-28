import { useMemo, useState, type ReactNode } from "react";
import type { Explored } from "@server/api/explore.ts";
import { thingOf } from "@web/lib/subject.ts";
import { useZoom } from "@web/lib/go.tsx";
import { Amount, type Asked, Chart, type ChartEvent, ChartGroup, type Columns, columnsOf, DeedMenu, MenuItem, Meter, nameWidth, Shade, Table, ThingMenu, usePlan } from "../kit/index.ts";
import { moment } from "../kit/chart/format.ts";
import { changed, type Drawn, isFar, needTens, tickerOf, wholeOf, writerOf } from "../question/figures.ts";
import css from "./explore.module.css";

export type Plotted = Pick<Explored, "title" | "means" | "start" | "step" | "past">;

/** Of several lines one is read: the one under the mouse, on the chart or in its table, else the one picked there, else the first. */
export function useRead(drawn: readonly Drawn[] | undefined) {
  const [pointed, onPoint] = useState<string | null>(null);
  const [picked, onSelect] = useState<string | null>(null);
  const shown = drawn?.filter(({ off }) => !off).map(({ line }) => line.id) ?? [];
  const chosen = [pointed, picked].find((id) => id !== null && shown.includes(id)) ?? null;
  return { lead: shown.length > 1 ? { id: chosen ?? shown[0]!, onPoint } : undefined, row: { selected: chosen, onSelect, onPoint } };
}
type Read = ReturnType<typeof useRead>;

/** The lines, in steps: each one says a length of time, not a moment. */
export function Lines({ of: { title, means, start, step, past }, drawn, lead, period, live, events, against, height }: { of: Plotted; drawn: readonly Drawn[]; lead: Read["lead"]; period: readonly [number, number]; live: boolean; events?: readonly ChartEvent[]; /** "Yesterday" */ against?: string; height: number }) {
  const zoom = useZoom();
  const shown = drawn.filter(({ off }) => !off);
  const series = shown.map(({ line, tone }) => ({ id: line.id, label: line.label, tone, values: line.values, fill: !lead }));
  const highest = Math.max(...[...series.map(({ values }) => values), past ?? []].flatMap((values) => values.map((value) => value ?? 0)));
  return (
    <ChartGroup period={period} events={events} now={live ? period[1] : undefined} onZoom={zoom}>
      <Chart title={title} kind="steps" combine="mean" quiet lead={lead} tens={needTens(means, drawn)} height={height} start={start} step={step} series={series} before={past && against ? { name: against, values: past } : undefined} format={writerOf(means)} formatTick={tickerOf(means)} max={wholeOf(means, highest)} />
    </ChartGroup>
  );
}
export const LinesWait = ({ period, height }: { period: readonly [number, number]; height: number }) => <ChartGroup period={period}><Chart waiting title="Explore" kind="steps" quiet height={height} /></ChartGroup>;

const DAY = 86_400_000;
const column = columnsOf<Drawn>();
/** A name is read whole up to here: beyond it, it is cut before its last letters. */
const LONGEST = 420;

/** What each line did, and the way to take one off the chart. `fields`: what it is one value of. */
export function LineTable({ asked, scrolls = false, of, drawn, row, head, fields, change = "Change", onToggle, onOnly, empty }: { /** Whose answer they are, where it has a block of its own. */ asked?: Asked<unknown>; /** In a block that ends with the window. */ scrolls?: boolean; of: Plotted | undefined; drawn: Drawn[] | undefined; row: Read["row"]; /** "Route" */ head: string; fields: readonly string[]; change?: string; onToggle: (id: string) => void; onOnly?: (value: string) => void; empty: ReactNode }) {
  const { means = {}, start = 0, step = 60_000, title = "Explore" } = of ?? {};
  const most = Math.max(0, ...(drawn ?? []).map(({ line }) => line.whole ?? 0));
  const { hasWhole, hasBars } = usePlan("lines", drawn && { hasWhole: drawn.some(({ line }) => line.whole !== null), hasBars: drawn.length > 1 && most > 0 }, { hasWhole: true, hasBars: true });
  const columns = useMemo((): Columns<Drawn> => {
    const write = writerOf(means);
    const as = /^(text|statement)$/.test(fields.join()) ? "sql" as const : undefined;
    const end = start + step * Math.max(0, ...(drawn ?? []).map(({ line }) => line.values.length));
    // Within a day the hour says which moment, without its date.
    const highest = ({ high }: Drawn["line"]) => (high ? { value: write(high.value), when: moment(high.at, step, end - start < 1.1 * DAY ? [high.at, high.at] : [start, end], false) } : null);
    const long = Math.max(96, ...(drawn ?? []).map(({ line }) => nameWidth(line.label, as) ?? line.label.length * 7.4));
    const wide = Math.max(drawn ? 120 : 172, ...(drawn ?? []).map(({ line }) => { const said = highest(line); return said ? `${said.value} at ${said.when}`.length * 8.6 + 24 : 0; }));
    return [
      column.accessor(({ line }) => line.label, { id: "name", header: head, cell: ({ row: { original: { line, tone, off } } }) => <Shade tone={tone} isOff={off} as={as}>{line.label}</Shade>, meta: { width: `minmax(${Math.min(LONGEST, Math.ceil(long) + 36)}px, 1fr)`, phone: "over" as const } }),
      column.accessor(({ line }) => line.now ?? -1, { id: "now", header: "Last", cell: ({ row: { original: { line } } }) => write(line.now), meta: { width: "88px", align: "end", phone: "84px" } }),
      // The chart says it on the line that is read. Alone, a line has no bar and its room is free.
      ...(hasBars ? [] : [column.accessor(({ line }) => line.high?.value ?? -1, { id: "high", header: "Highest", cell: ({ row: { original: { line } } }) => { const said = highest(line); return said ? <span><Amount>{said.value}</Amount> <span className={css.muted}>at {said.when}</span></span> : "–"; }, meta: { width: `${Math.round(wide)}px`, align: "end", phone: false } })]),
      ...(hasBars ? [column.accessor(({ line }) => line.whole ?? 0, { id: "part", header: "", enableSorting: false, cell: ({ row: { original: { line, tone } } }) => <Meter value={line.whole ?? 0} of={most} tone={tone} label={`${write(line.whole)}, the most is ${write(most)}`} />, meta: { width: "minmax(80px, 1fr)", phone: false, waits: "bar" } })] : []),
      ...(hasWhole ? [column.accessor(({ line }) => line.whole ?? -1, { id: "whole", header: "In all", cell: ({ row: { original: { line } } }) => write(line.whole), meta: { width: "88px", align: "end", phone: "minmax(0, 1fr)" } })] : []),
      column.accessor(({ line }) => (line.change === "new" ? Number.MAX_VALUE : (line.change ?? -2)), { id: "change", header: change, cell: ({ row: { original: { line } } }) => <span className={isFar(line.change) ? undefined : css.muted}>{changed(line.change)}</span>, meta: { width: change === "Change" ? "88px" : "120px", align: "end", phone: change === "Change" ? "84px" : "104px" } }),
    ];
  }, [means, head, fields, change, start, step, drawn, most, hasWhole, hasBars]);
  const actions = ({ line, off }: Drawn) => {
    const thing = thingOf(fields, line.id === "all" ? "" : line.id);
    const own = <MenuItem icon={off ? "plus" : "minus"} onSelect={() => onToggle(line.id)}>{off ? "Put it on the chart" : "Take it off the chart"}</MenuItem>;
    return thing ? <ThingMenu of={thing} onOnly={onOnly && (() => onOnly(line.id))}>{own}</ThingMenu> : <DeedMenu to={{}}>{own}</DeedMenu>;
  };
  return <Table label={`${title}, one line for each ${head.toLowerCase()}`} fit={!scrolls} columns={columns} rows={drawn} rowId={({ line }) => line.id} of={asked} bars {...(!drawn || drawn.length > 1 ? { ...row, onOpen: onToggle } : {})} actions={!drawn || drawn.length > 1 || fields.length ? actions : undefined} empty={empty} />;
}
