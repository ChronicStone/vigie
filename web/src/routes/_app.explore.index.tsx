import { createFileRoute } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { Builder } from "../explore/page.tsx";
import { exploreSearch } from "../explore/search.ts";

export const Route = createFileRoute("/_app/explore/")({ staticData: { tools: ["services", "period", "live"] }, validateSearch: exploreSearch, component: ExplorePage });

function ExplorePage() {
  return <Builder {...useAddress(Route)} />;
}
