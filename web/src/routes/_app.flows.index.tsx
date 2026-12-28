import { createFileRoute } from "@tanstack/react-router";
import { processBoardFn } from "@web/fns/processes.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { z } from "@web/lib/search.ts";
import { typed } from "@web/lib/words.ts";
import { CALM, FlowBlock, FoundBlock, LOUD, type Place, placeOf, QuietFlows } from "../flows/blocks.tsx";
import { ofThings, ofVisits, type Seen } from "../flows/seen.ts";
import { Answer, Block, Code, Sheet, Unmatched, usePlan } from "../kit/index.ts";
import { BarTools } from "../shell/bar.tsx";
import { Find } from "../shell/find.tsx";

export const Route = createFileRoute("/_app/flows/")({ validateSearch: z.object({ q: typed }), staticData: { tools: ["period", "live"] }, component: FlowsPage });

/** Past this many, those nothing goes through become rows. */
const BLOCKS = 8;
type Board = Awaited<ReturnType<typeof processBoardFn>>;
type Plan = { loud: Place[]; calm: Place[]; quiet: boolean };
const FIRST: Plan = { loud: [LOUD], calm: [CALM, CALM], quiet: false };

/** What needs a person first, then where something goes on. */
function sorted({ processes, visits }: Board, wanted: string) {
  const all = [...processes.map(ofThings), ...visits.map(ofVisits)].filter(({ title }) => title.toLowerCase().includes(wanted));
  const [loud, calm] = [all.filter(({ isBad }) => isBad), all.filter(({ isBad }) => !isBad).toSorted((a, b) => Number(b.isLive) - Number(a.isLive))];
  return all.length > BLOCKS ? { loud, calm: calm.filter(({ isLive }) => isLive), quiet: calm.filter(({ isLive }) => !isLive) } : { loud, calm, quiet: [] };
}

/** So many steps keep their names in half of the page. */
const FITS_HALF = 3;
/** Which flows stand two by two: those next to each other that are both short enough. */
export function halvesOf(places: readonly Pick<Place, "steps">[]) {
  const fits = places.map(({ steps }) => steps.length <= FITS_HALF);
  const halves: boolean[] = [];
  while (halves.length < fits.length) halves.push(...(fits[halves.length] && fits[halves.length + 1] ? [true, true] : [false]));
  return halves;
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

function Flows({ board, q, onClear }: { board?: Board; q: string; onClear: () => void }) {
  const seen = board && sorted(board, q.trim().toLowerCase());
  const plan = usePlan("flows", seen && { loud: seen.loud.map(placeOf), calm: seen.calm.map(placeOf), quiet: seen.quiet.length > 0 }, FIRST);
  const found = board?.found ?? [];
  if (seen && !plan.loud.length && !plan.calm.length && !plan.quiet && !found.length) return <Unmatched text={q} onClear={onClear} />;
  const halves = halvesOf(plan.calm);
  const block = (flows: Seen[] | undefined, half?: readonly boolean[]) => (place: Place, i: number) => <FlowBlock key={flows?.[i]!.id ?? i} flow={flows?.[i]} place={place} half={half?.[i] ?? false} />;
  return (
    <Sheet>
      {found.length > 0 && <FoundBlock rows={found} />}
      {plan.loud.map(block(seen?.loud))}
      {plan.calm.map(block(seen?.calm, halves))}
      {plan.quiet && <QuietFlows flows={seen?.quiet} />}
    </Sheet>
  );
}

const EXAMPLE = `import { vigie, route } from "@vigiejs/sdk";
import { MakeLabel, SendInvoice } from "./app/jobs";

export const order = vigie.entity("order", { label: "Orders" });

vigie.flow("shipping", {
  follow: order,
  steps: {
    paid: { on: route("orders.pay"), id: ({ params }) => params.id },
    invoiced: { on: SendInvoice, within: "5m" },
    labelled: { on: MakeLabel, within: "15m" },
  },
});`;
const First = () => <Sheet><Block kind="steps" title="Write your first flow"><Code lang="ts">{EXAMPLE}</Code></Block></Sheet>;
