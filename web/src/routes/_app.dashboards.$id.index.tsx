import { createFileRoute } from "@tanstack/react-router";
import { lazy, Suspense, useCallback } from "react";
import { BoardToCome, Dashboard } from "../boards/board.tsx";
import { boardSearch, type BoardSearch } from "../boards/search.ts";
import { useLayouts } from "@web/lib/definitions.ts";

export const Route = createFileRoute("/_app/dashboards/$id/")({ staticData: { tools: ["period", "live"] }, validateSearch: boardSearch, component: DashboardRoute });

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
