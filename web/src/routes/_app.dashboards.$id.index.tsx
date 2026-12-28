import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useCallback } from "react";
import { z } from "@web/lib/search.ts";
import { BoardToCome, type BoardSearch, Dashboard } from "../boards/board.tsx";
import { useLayouts } from "@web/lib/definitions.ts";

const search = z.object({ edit: z.literal(true).optional().catch(undefined), chart: z.string().optional().catch(undefined), version: z.number().int().min(1).optional().catch(undefined) });
export const Route = createFileRoute("/_app/dashboards/$id/")({ staticData: { tools: ["period", "live"] }, validateSearch: search, component: DashboardRoute });

/** Its blocks are of all kinds: whoever opens a dashboard made here does not wait for them. */
const CodeDashboard = lazy(() => import("../definitions/dashboard.tsx"));

/** One that is written in the project's definitions is drawn from there. */
function DashboardRoute() {
  const { id } = Route.useParams();
  const asked = Route.useSearch();
  const navigate = Route.useNavigate();
  const { layouts, known } = useLayouts();
  const set = useCallback(({ edit, chart, version }: BoardSearch) => void navigate({ search: (now) => ({ ...now, edit, chart, version }), replace: edit === true }), [navigate]);
  if (!known) return <BoardToCome id={id} />;
  if (!Object.hasOwn(layouts.dashboards, id)) return <Dashboard id={id} search={asked} onSearch={set} />;
  const waiting = <BoardToCome id={id} title={layouts.dashboards[id]?.title} />;
  return <Suspense fallback={waiting}><CodeDashboard id={id} waiting={waiting} /></Suspense>;
}
