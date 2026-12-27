import { useMemo } from "react";
import { createFileRoute } from "@tanstack/react-router";
import type { Block as Drawn, View } from "@sdk";
import { customPageFn, eventsBlockFn } from "@web/fns/tasks.ts";
import { errorStatus, useScoped } from "@web/lib/api.ts";
import { num } from "@web/lib/format.ts";
import { toOf } from "@web/lib/subject.ts";
import { Go, useGo } from "@web/shell/go.tsx";
import { BarTools, PageName } from "@web/shell/bar.tsx";
import css from "../definitions/definitions.module.css";
import { FiguresToCome, PanelToCome, SqlFigures, SqlPanel } from "../definitions/sql.tsx";
import { Viewed } from "../definitions/view.tsx";
import { written } from "@web/lib/write.ts";
import { CopyToEdit } from "../boards/elsewhere.tsx";
import { OneShade } from "../question/inks.tsx";
import { Answer, Block, ButtonLink, columnsOf, Empty, Hole, Pad, Sheet, State, Table, type Columns, usePlan } from "../kit/index.ts";

/** A page that a definition of the first version describes. */
export const Route = createFileRoute("/_app/dashboards/pages/$id")({ staticData: { tools: ["period", "live"] }, component: Page });

type Stat = Extract<Drawn, { b: "stat" }>;
type Events = Extract<Drawn, { b: "events" }>;
type Piece = { is: "figures"; items: Stat[] } | { is: "block"; block: Drawn; span: 6 | 12 };

/** Figures that follow each other share one line. Two blocks side by side take half each. */
function piecesOf(layout: readonly Drawn[]) {
  const pieces: Piece[] = [];
  const add = (block: Drawn, span: 6 | 12): void => {
    if (block.b === "row") return block.children.forEach((child) => add(child, block.children.length > 1 ? 6 : 12));
    const last = pieces.at(-1);
    if (block.b !== "stat") pieces.push({ is: "block", block, span });
    else if (last?.is === "figures") last.items.push(block);
    else pieces.push({ is: "figures", items: [block] });
  };
  for (const block of layout) add(block, 12);
  return pieces;
}

/** What the page is made of, without its answers: it stands there while it is read again. */
type Plan = { title: string; now: boolean; funnels: { title: string; steps: number }[]; pieces: ({ is: "figures"; names: string[] } | { is: "block"; title: string; of: "chart" | "rows" | "events"; span: 6 | 12 })[] };
const FIRST: Plan = { title: "", now: true, funnels: [], pieces: [{ is: "figures", names: ["", "", ""] }, { is: "block", title: "", of: "chart", span: 12 }] };
const kindOf = ({ b }: Drawn) => (b === "series" ? "chart" : b === "events" ? "events" : "rows");
const titleOf = (block: Drawn) => ("title" in block ? block.title : "");

function Page() {
  const { id } = Route.useParams();
  const page = useScoped(customPageFn, { id });
  const own = page.data;
  const pieces = useMemo(() => own && piecesOf(JSON.parse(own.layout) as Drawn[]), [own]);
  const plan = usePlan(`page ${id}`, own && pieces ? {
    title: own.title, now: own.state !== "null" || Boolean(own.process), funnels: own.funnels.map(({ title, steps }) => ({ title, steps: steps.length })),
    pieces: pieces.map((piece): Plan["pieces"][number] => (piece.is === "figures" ? { is: "figures", names: piece.items.map(titleOf) } : { is: "block", title: titleOf(piece.block), of: kindOf(piece.block), span: piece.span })),
  } : undefined, FIRST);
  if (page.error && errorStatus(page.error) === 404) return <><PageName>Dashboard</PageName><Empty action={<ButtonLink render={<Go to="/dashboards" />}>All dashboards</ButtonLink>}>This dashboard is gone</Empty></>;
  return (
    <>
      <PageName>{plan.title || "Dashboard"}</PageName>
      <BarTools><CopyToEdit to={`/dashboards/pages/${encodeURIComponent(id)}`} /></BarTools>
      <Answer of={page} waiting={<ToCome plan={plan} />}>
        {(there) => (
          <OneShade key={id}><Sheet>
            {plan.now && <Block span={12} kind="service" title="Now" link={there.process ? <Go to={toOf({ is: "flow", id: there.process }).to} /> : undefined}><Pad><Viewed view={JSON.parse(there.state) as View} /></Pad></Block>}
            {there.funnels.map((funnel) => <Block key={funnel.title} span={12} kind="steps" title={funnel.title}><Steps title={funnel.title} steps={funnel.steps} /></Block>)}
            {pieces!.map((piece, i) => (piece.is === "figures" ? <SqlFigures key={i} widgets={piece.items.map(({ title, sql, unit, tone }) => ({ type: "stat", title, sql, unit, tone }))} /> : <One key={i} block={piece.block} span={piece.span} />))}
          </Sheet></OneShade>
        )}
      </Answer>
    </>
  );
}

function ToCome({ plan }: { plan: Plan }) {
  return (
    <Sheet>
      {plan.now && <Block span={12} kind="service" title="Now"><Pad><Hole w={132} /></Pad></Block>}
      {plan.funnels.map(({ title }) => <Block key={title} span={12} kind="steps" title={title}><Steps title={title} /></Block>)}
      {plan.pieces.map((piece, i) => (piece.is === "figures" ? <FiguresToCome key={i} names={piece.names} /> : piece.of === "events" ? <Block key={i} span={piece.span} kind="logs" title={piece.title}><Table label={piece.title} fit columns={LINES} rows={undefined} rowId={({ id }) => id} empty={null} /></Block> : <PanelToCome key={i} title={piece.title} span={piece.span} isChart={piece.of === "chart"} />))}
    </Sheet>
  );
}

function One({ block, span }: { block: Drawn; span: 6 | 12 }) {
  if (block.b === "series") return <SqlPanel span={span} widget={{ type: block.kind === "lines" ? "lines" : "bars", title: block.title, sql: block.sql }} />;
  if (block.b === "table") return <SqlPanel span={span} widget={{ type: "table", title: block.title, sql: block.sql }} />;
  if (block.b === "events") return <Lines block={block} span={span} />;
  return null;
}

type Step = { label: string; note: string; bad: boolean; value: number };
const step = columnsOf<Step>();
const STEPS: Columns<Step> = [
  step.accessor("label", { header: "Step", cell: ({ row: { original } }) => <>{original.label} <span className={css.note}>{original.note}</span></>, meta: { width: "minmax(0, 1fr)" } }),
  step.accessor("value", { header: "How many", cell: ({ row: { original } }) => (original.bad && original.value > 0 ? <State tone="bad">{num(original.value)}</State> : num(original.value)), meta: { width: "110px", align: "end" } }),
];
function Steps({ title, steps }: { title: string; steps?: Step[] }) {
  const most = Math.max(1, ...(steps ?? []).map(({ value }) => value));
  return <Table label={title} fit bare columns={STEPS} rows={steps} rowId={({ label }) => label} share={({ value }) => value / most} empty="It has no step" />;
}

type Line = Awaited<ReturnType<typeof eventsBlockFn>>[number];
const line = columnsOf<Line>();
const LINES: Columns<Line> = [
  line.accessor("t", { header: "When", cell: (cell) => written(cell.getValue(), { kind: "time" }), meta: { width: "132px" } }),
  line.accessor((event) => (event.kind === "task" ? event.taskKind : `${event.method} ${event.route}`), { id: "what", header: "What", meta: { width: "minmax(180px, 280px)" } }),
  line.accessor((event) => event.why || event.body, { id: "says", header: "Says", meta: { width: "minmax(180px, 1fr)", phone: false } }),
];
function Lines({ block, span }: { block: Events; span: 6 | 12 }) {
  const go = useGo();
  const asked = useScoped(eventsBlockFn, { match: block.where, limit: block.limit ?? 12 });
  return <Block span={span} kind="logs" title={block.title}><Table label={block.title} fit columns={LINES} rows={asked.data} of={asked} rowId={({ id }) => id} onOpen={(id) => go("/logs", { event: id })} empty="None in this period" /></Block>;
}
