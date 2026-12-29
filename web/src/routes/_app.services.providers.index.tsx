import { createFileRoute } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { ProvidersConsole } from "../services/providers.tsx";
import { providerSearch } from "../services/search.ts";

export const Route = createFileRoute("/_app/services/providers/")({ validateSearch: providerSearch, staticData: { tools: ["services", "period", "live"] }, component: ProvidersPage });

function ProvidersPage() {
  return <ProvidersConsole {...useAddress(Route)} />;
}
