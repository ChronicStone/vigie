import { useEffect } from "react";
import { useScope } from "@web/lib/scope.ts";
import { Chart, ChartGroup, type ChartProps, type Columns, columnsOf, Empty, EmptyToCome, Figures, keepTime, lastTime, Recorded, Table } from "../kit/index.ts";
import { SqlRows } from "../shell/sql-rows.tsx";

/** What a block of the definitions draws is known with its answer. Until then it is the drawing of the last time, or the one its question asks for. */
type Shape = { is: "chart"; kind: ChartProps["kind"]; names: string[] } | { is: "groups" | "rows" | "one" | "none" };
const known = (title: string) => `answer ${title}`;
/** Beside a drawing: what it is, for the next wait. */
export function Kept({ title, as }: { title: string; as: Shape }) { useShape(title, as); return null; }
const useShape = (title: string, shape: Shape) => { const said = JSON.stringify(shape); useEffect(() => keepTime(known(title), JSON.parse(said)), [title, said]); };

export const HIGH = 180;

/** `isChart`: what its question asks for, the first time. */
export function ToCome({ title, isChart }: { title: string; isChart: boolean }) {
  const { from, to } = useScope();
  const shape = lastTime<Shape>(known(title)) ?? (isChart ? { is: "chart", kind: "bars", names: [""] } : { is: "groups" });
  if (shape.is === "chart") return <ChartGroup period={[from, to]}><Chart waiting title={title} kind={shape.kind} height={HIGH} series={shape.names.map((label, i) => ({ id: String(i), label, tone: 1 as const }))} /></ChartGroup>;
  if (shape.is === "groups") return <Groups title={title} />;
  if (shape.is === "rows") return <SqlRows title={title} />;
  if (shape.is === "one") return <Figures waiting label={title} figures={[{ id: "one", label: title }]} />;
  return <EmptyToCome />;
}

/** Why there is nothing, which is remembered too. */
export function None({ title, children }: { title: string; children: string }) {
  useShape(title, { is: "none" });
  return <Empty>{children}</Empty>;
}

type Group = { id: string; name: string; value: string; part: number };
const group = columnsOf<Group>();
const GROUPS: Columns<Group> = [group.accessor("name", { header: "Name", cell: (cell) => <Recorded name="">{cell.getValue()}</Recorded>, meta: { width: "minmax(0, 1fr)" } }), group.accessor("value", { header: "Value", meta: { width: "120px", align: "end" } })];
/** The first ones, a bar behind each name. */
export function Groups({ title, rows }: { title: string; rows?: Group[] }) {
  return <Table label={title} fit bare columns={GROUPS} rows={rows} rowId={({ id }) => id} share={({ part }) => part} empty="None in this period" />;
}
