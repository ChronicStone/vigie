import { createFileRoute, redirect } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { typed } from "@web/lib/words.ts";
import { QueuesConsole } from "../jobs/console.tsx";
import { queueSearch } from "../jobs/search.ts";

export const Route = createFileRoute("/_app/jobs/")({
  validateSearch: queueSearch.extend({ q: typed }),
  // The queues that were looked for, in the links of before.
  beforeLoad: ({ search: { q, ...search } }) => { if (q) throw redirect({ to: "/jobs", search: { ...search, find: q }, replace: true }); },
  staticData: { tools: ["services", "period", "live"] },
  component: QueuesPage,
});

function QueuesPage() {
  return <QueuesConsole {...useAddress(Route)} />;
}
