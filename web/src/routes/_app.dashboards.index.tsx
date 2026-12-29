import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import { BoardList, type Shown } from "../boards/list.tsx";

const search = z.object({ q: z.string().optional().catch(undefined), of: z.enum(["code", "custom", "vigie"]).optional().catch(undefined), as: z.literal("list").optional().catch(undefined) });
export const Route = createFileRoute("/_app/dashboards/")({ staticData: { tools: ["period"] }, validateSearch: search, component: DashboardsPage });

function DashboardsPage() {
  const { q, of, as } = Route.useSearch();
  const navigate = Route.useNavigate();
  return <BoardList q={q} of={of} as={as} set={(next: Shown) => void navigate({ search: (now) => ({ ...now, ...next }), replace: true })} />;
}
