import { createFileRoute } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { exploreSearch } from "../explore/search.ts";
import { SqlPage } from "../explore/sql.tsx";

export const Route = createFileRoute("/_app/explore/sql")({ staticData: { tools: ["period", "live"] }, validateSearch: exploreSearch, component: ExploreSqlPage });

function ExploreSqlPage() {
  return <SqlPage {...useAddress(Route)} />;
}
