import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import { BoardList } from "../boards/list.tsx";

const search = z.object({ q: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/_app/dashboards/")({ staticData: { tools: [] }, validateSearch: search, component: DashboardsPage });

function DashboardsPage() {
  const { q } = Route.useSearch();
  const navigate = Route.useNavigate();
  return <BoardList text={q} onText={(text) => void navigate({ search: (now) => ({ ...now, q: text }), replace: true })} />;
}
