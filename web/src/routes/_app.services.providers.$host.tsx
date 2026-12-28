import { createFileRoute } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { ProvidersConsole } from "../services/providers.tsx";
import { providerSearch } from "../services/search.ts";

export const Route = createFileRoute("/_app/services/providers/$host")({ validateSearch: providerSearch, staticData: { tools: ["services", "period", "live"] }, component: OneProvider });

function OneProvider() {
  const { host } = Route.useParams();
  return <ProvidersConsole host={host} {...useAddress(Route)} />;
}
