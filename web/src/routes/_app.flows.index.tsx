import { useEffect } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { processBoardFn } from "@web/fns/processes.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import * as say from "@web/lib/say.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { typed } from "@web/lib/words.ts";
import { FIRST, FlowBlock, FoundBlock, HealthyBlock, healthyOf, LostBlock, type Place, placeOf, QuietBlock } from "../flows/blocks.tsx";
import { ofThings, ofVisits, planOf, type Seen } from "../flows/seen.ts";
import { Answer, Block, Code, keepTime, lastTime, Parts, placesOf, type ReachedPlace, Sheet, type Span, Unmatched, usePlan } from "../kit/index.ts";
import { BarTools } from "../shell/bar.tsx";
import { Find } from "../shell/find.tsx";

export const Route = createFileRoute("/_app/flows/")({ validateSearch: z.object({ q: typed }), staticData: { tools: ["period", "live"] }, component: FlowsPage });

type Board = Awaited<ReturnType<typeof processBoardFn>>;
/** `first`: the one that is drawn in full. */
type Plan = { first: Place | null; lost: Place[]; healthy: ReachedPlace[]; quiet: string[] };
const PLAN: Plan = { first: FIRST, lost: [], healthy: [], quiet: [] };

const allOf = ({ processes, visits }: Board) => [...processes.map(ofThings), ...visits.map((one) => ofVisits(one))];
/** The one that needs a person most is drawn in full, or else the one that most went through. */
function sorted(board: Board, wanted: string) {
  const all = allOf(board).filter(({ title }) => title.toLowerCase().includes(wanted));
  const [wrong, well] = [all.filter(({ tag }) => tag), all.filter(({ tag, isLive }) => !tag && isLive).toSorted((a, b) => b.done - a.done)];
  const first = wrong[0] ?? well[0];
  return { first, lost: wrong.slice(1), healthy: well.filter((one) => one !== first), quiet: all.filter(({ tag, isLive }) => !tag && !isLive) };
}

function FlowsPage() {
  const { at: { q = "" }, step } = useAddress(Route);
  const page = (board?: Board) => <Flows board={board} q={q} onClear={() => step({ q: undefined })} />;
  return (
    <>
      <BarTools><Find what="Find a flow, an order" q={q} /></BarTools>
      <Answer of={useScoped(processBoardFn, { q: q || undefined })} waiting={page()}>{(board) => (board.processes.length || board.visits.length ? page(board) : <First />)}</Answer>
    </>
  );
}

/** The page of a flow waits in its own shape the first time too: the list has read its steps. */
const useShapes = (board?: Board) => useEffect(() => {
  for (const seen of board ? allOf(board) : []) if (!lastTime(`plan flow ${seen.id}`)) keepTime(`plan flow ${seen.id}`, planOf(seen, 1));
}, [board]);

function Flows({ board, q, onClear }: { board?: Board; q: string; onClear: () => void }) {
  const { params } = useScope();
  useShapes(board);
  const seen = board && sorted(board, q.trim().toLowerCase());
  const lostOf = (flow?: Seen) => flow && board!.lost.filter(({ process }) => process === flow.id);
  const titles = (flows: Seen[]) => flows.map(({ title }) => title);
  const plan = usePlan("flows", seen && { first: seen.first ? placeOf(seen.first) : null, lost: seen.lost.map((flow) => placeOf(flow, lostOf(flow))), healthy: placesOf(seen.healthy.map(healthyOf)), quiet: titles(seen.quiet) }, PLAN);
  const found = board?.found ?? [];
  if (seen && !plan.first && !plan.quiet.length && !found.length) return <Unmatched text={q} onClear={onClear} />;
  const lost = plan.lost.map((place, i) => <LostBlock key={seen?.lost[i]!.id ?? i} flow={seen?.lost[i]} place={place} lost={lostOf(seen?.lost[i])} now={params.to} />);
  const well = plan.healthy.length > 0 && <HealthyBlock key="healthy" flows={seen?.healthy} places={plan.healthy} />;
  const quiet = plan.quiet.length > 0 && <QuietBlock key="quiet" flows={seen?.quiet} names={plan.quiet} over={say.length(params.to - params.from)} isAll={!plan.first} />;
  // What is wrong has two columns at most, and what is not has the last one.
  const columns = (lost.length > 1 ? [lost.filter((_, i) => i % 2 === 0), lost.filter((_, i) => i % 2), [well, quiet]] : [lost, [well], [quiet]]).filter((column) => column.some(Boolean));
  return (
    <>
      {found.length > 0 && <FoundBlock rows={found} />}
      {plan.first && <FlowBlock flow={seen?.first} place={plan.first} />}
      <Sheet fills>{columns.map((column, i) => <Parts key={i} span={SPANS[columns.length]}>{column}</Parts>)}</Sheet>
    </>
  );
}
const SPANS: Record<number, Span> = { 1: 12, 2: 6, 3: 4 };

const EXAMPLE = `import { defineEntity, defineFlow, route } from "@vigiejs/sdk";
import { MakeLabel, SendInvoice } from "./app/jobs";

export const order = defineEntity("order", { label: "Orders" });

defineFlow("shipping", {
  follow: order,
  steps: {
    paid: { on: route("orders.pay"), id: ({ params }) => params.id },
    invoiced: { on: SendInvoice, within: "5m" },
    labelled: { on: MakeLabel, within: "15m" },
  },
});`;
const First = () => <Sheet><Block kind="steps" title="Write your first flow"><Code lang="ts">{EXAMPLE}</Code></Block></Sheet>;
