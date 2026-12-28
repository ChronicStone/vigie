import { createFileRoute, redirect } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { QueuesConsole } from "../jobs/console.tsx";
import { queueSearch, runSearch } from "../jobs/search.ts";
import { PageName } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/jobs/kinds/$kind")({
  validateSearch: runSearch.extend(queueSearch.shape),
  // What was searched, sorted or read beside its runs is on the page of every run now.
  beforeLoad: ({ params: { kind }, search: { find: _, ...search } }) => { if (search.q || search.by || search.cause || search.at) throw redirect({ to: "/jobs/runs", search: { ...search, kind }, replace: true }); },
  staticData: { tools: ["services", "period", "live"] },
  component: QueuePage,
});

function QueuePage() {
  const { kind } = Route.useParams();
  return <><PageName>{kind}</PageName><QueuesConsole kind={kind} {...useAddress(Route)} /></>;
}
