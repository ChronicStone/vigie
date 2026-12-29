import { createFileRoute } from "@tanstack/react-router";
import { useCallback } from "react";
import { z } from "@web/lib/search.ts";
import { MapPage, type Where } from "../map/map.tsx";

const text = z.string().optional().catch(undefined);
const search = z.object({ pick: text, way: text, thing: text, at: text });

export const Route = createFileRoute("/_app/map")({ validateSearch: search, staticData: { tools: ["period", "live"] }, component: Page });

function Page() {
  const where = Route.useSearch();
  const navigate = Route.useNavigate();
  const step = useCallback((patch: Where, how?: "replace") => void navigate({ search: (now) => ({ ...now, ...patch }), replace: how === "replace" }), [navigate]);
  return <MapPage where={where} step={step} />;
}
