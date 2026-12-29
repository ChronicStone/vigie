import { createFileRoute, redirect } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { QueuesConsole } from "../jobs/console.tsx";
import { queueSearch, runSearch, runsOf } from "../jobs/search.ts";
import { PageName } from "../shell/bar.tsx";

export const Route = createFileRoute("/_app/jobs/kinds/$kind")({
  validateSearch: runSearch.extend(queueSearch.shape),
  beforeLoad: ({ params, search }) => { const runs = runsOf(params.kind, search); if (runs) throw redirect({ to: "/jobs/runs", search: runs, replace: true }); },
  staticData: { tools: ["services", "period", "live"] },
  component: QueuePage,
});

function QueuePage() {
  const { kind } = Route.useParams();
  return <><PageName>{kind}</PageName><QueuesConsole kind={kind} {...useAddress(Route)} /></>;
}
