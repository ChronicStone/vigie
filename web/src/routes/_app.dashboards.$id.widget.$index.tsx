import { createFileRoute, redirect } from "@tanstack/react-router";

/** Before V2 a chart was changed on a page of its own. The links to it open the dashboard, with that chart picked. */
export const Route = createFileRoute("/_app/dashboards/$id/widget/$index")({
  beforeLoad: ({ params: { id, index }, search }) => { throw redirect({ to: "/dashboards/$id", params: { id }, search: { ...search, edit: true, chart: `w${index}` } as never, replace: true }); },
});
