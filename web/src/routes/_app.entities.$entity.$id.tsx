import { createFileRoute } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { useLayouts } from "@web/lib/definitions.ts";
import { z } from "@web/lib/search.ts";
import { spoken } from "../definitions/order.ts";
import { ThingAt } from "../definitions/thing.tsx";

export const Route = createFileRoute("/_app/entities/$entity/$id")({ validateSearch: z.object({ step: z.string().optional().catch(undefined) }), staticData: { tools: ["live"] }, component: EntityRoute });

function EntityRoute() {
  const { entity, id } = Route.useParams();
  const { at, step } = useAddress(Route);
  const { layouts } = useLayouts();
  const label = layouts.entities[entity]?.title ?? spoken(entity);
  const up = { label, all: `All ${label.charAt(0).toLowerCase()}${label.slice(1)}`, to: `/entities/${encodeURIComponent(entity)}` };
  return <ThingAt key={`${entity}/${id}`} asks={{ entity, id }} of={entity} id={id} up={up} picked={at.step} onPick={(kind) => step({ step: kind })} />;
}
