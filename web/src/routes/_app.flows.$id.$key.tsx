import { createFileRoute } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { z } from "@web/lib/search.ts";
import { toOf } from "@web/lib/subject.ts";
import { ThingAt } from "../definitions/thing.tsx";

export const Route = createFileRoute("/_app/flows/$id/$key")({ validateSearch: z.object({ step: z.string().optional().catch(undefined) }), staticData: { tools: ["live"] }, component: OneRoute });

/** One order, one invoice: the same page as that of an entity of the project, reached through the flow. */
function OneRoute() {
  const { id, key } = Route.useParams();
  const { at, step } = useAddress(Route);
  return <ThingAt key={key} asks={{ process: id, key }} of={id} id={key} up={{ label: "Flows", all: "Open flow", ...toOf({ is: "flow", id }) }} upOf={({ road }) => road?.process.title} picked={at.step} onPick={(kind) => step({ step: kind })} />;
}
