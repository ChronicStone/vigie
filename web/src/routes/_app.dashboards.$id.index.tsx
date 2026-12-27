import { createFileRoute } from "@tanstack/react-router";
import { useCallback } from "react";
import { z } from "@web/lib/search.ts";
import { BoardToCome, type BoardSearch, Dashboard } from "../boards/board.tsx";
import { CodeDashboard } from "../definitions/dashboard.tsx";
import { useLayouts } from "@web/lib/definitions.ts";

const search = z.object({ edit: z.literal(true).optional().catch(undefined), chart: z.string().optional().catch(undefined), version: z.number().int().min(1).optional().catch(undefined) });
export const Route = createFileRoute("/_app/dashboards/$id/")({ staticData: { tools: ["period", "live"] }, validateSearch: search, component: DashboardRoute });

/** One that is written in the project's definitions is drawn from there. */
function DashboardRoute() {
  const { id } = Route.useParams();
  const asked = Route.useSearch();
  const navigate = Route.useNavigate();
  const { layouts, known } = useLayouts();
  const set = useCallback(({ edit, chart, version }: BoardSearch) => void navigate({ search: (now) => ({ ...now, edit, chart, version }), replace: edit === true }), [navigate]);
  if (!known) return <BoardToCome id={id} />;
  return Object.hasOwn(layouts.dashboards, id) ? <CodeDashboard id={id} waiting={<BoardToCome id={id} title={layouts.dashboards[id]?.title} />} /> : <Dashboard id={id} search={asked} onSearch={set} />;
}
