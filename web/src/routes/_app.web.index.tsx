import { createFileRoute } from "@tanstack/react-router";
import type { WebFigureName, WebOverview } from "@server/api/web-types.ts";
import { webOverviewFn } from "@web/fns/web.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { useScope } from "@web/lib/scope.ts";
import { z } from "@web/lib/search.ts";
import { Answer, Block, ChartGroup, Note, Sheet, usePlan } from "../kit/index.ts";
import { BarServices } from "../shell/bar.tsx";
import { useZoom } from "../shell/go.tsx";
import { HereNow, NoFlow, NoVisit, Only } from "../web/around.tsx";
import { NAMES, WebChart, WebFigures, WebFlow, WebPages, WebPeople, WebSources } from "../web/overview.tsx";
import { only as facts, type Fact, periodsOf, withFact } from "../web/words.tsx";

const search = z.object({
  /** The figure the chart draws. */
  show: z.enum(NAMES as [WebFigureName, ...WebFigureName[]]).optional().catch(undefined),
  /** Drawn over the period before. */
  vs: z.boolean().optional().catch(undefined),
  /** Only the visits that have this: { country: "FR" }. */
  only: facts,
  /** The flow whose end is the last column. */
  flow: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/web/")({ validateSearch: search, staticData: { tools: ["services", "period", "live"] }, component: Overview });

/** What it had the last time: whether a flow follows a visit, how many steps it has, and the name of its end. */
const planOf = ({ flow, sample, unread }: WebOverview) => ({ steps: flow?.steps.length ?? 0, end: flow?.end ?? null, unread, isAsked: sample === null });

function Overview() {
  const { at: { show = "views", vs = false, only, flow }, step } = useAddress(Route);
  const { from, to, custom, range, live } = useScope();
  const asked = useScoped(webOverviewFn, { only, flow }, { refetchInterval: live ? 5000 : 30_000, moves: ["only", "flow"] });
  const zoom = useZoom();
  const { data } = asked;
  const isEmpty = data !== undefined && data.figures.visits.value === 0;
  const plan = usePlan("web", isEmpty ? undefined : data && planOf(data), { steps: 5, end: "", unread: null as string | null, isAsked: true });
  const onOnly = (fact: Fact, value: string | undefined) => step({ only: withFact(only, fact, value) });
  const page = (its: WebOverview | undefined) => (
    <ChartGroup period={[from, to]} now={custom ? undefined : to} onZoom={zoom}>
      <Only of={only} onOnly={onOnly} />
      <Sheet>
        <WebFigures data={its} value={show} onChange={(next) => step({ show: next === "views" ? undefined : next })} periods={periodsOf(range)} isCompared={vs} onCompare={(is) => step({ vs: is || undefined })} />
        <WebChart data={its} shown={show} periods={periodsOf(range)} isCompared={vs} />
        <WebPages data={its} on={only?.page} onOnly={(page) => onOnly("page", page)} />
        <WebPeople data={its} only={only} onOnly={onOnly} />
        {plan.steps > 0 ? <WebFlow data={its} steps={plan.steps} onFlow={(id) => step({ flow: id })} /> : plan.unread ? <Block span={7} kind="steps" title="Flow"><Note>{plan.unread}</Note></Block> : plan.isAsked && <NoFlow />}
        <WebSources data={its} end={plan.end} only={only} onOnly={onOnly} />
      </Sheet>
    </ChartGroup>
  );
  return (
    <>
      <BarServices of={data?.sites} />
      <HereNow n={data?.here} />
      {isEmpty ? <NoVisit of={data} only={only} onAll={() => step({ only: undefined })} behind={page(undefined)} /> : <Answer of={asked} waiting={page(undefined)}>{page}</Answer>}
    </>
  );
}
