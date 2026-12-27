import { createFileRoute } from "@tanstack/react-router";
import { thingFileFn } from "@web/fns/processes.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { useLayouts } from "@web/lib/definitions.ts";
import { z } from "@web/lib/search.ts";
import { spoken } from "../definitions/order.ts";
import { ThingFile, type File } from "../definitions/thing.tsx";
import { Answer } from "../kit/index.ts";

export const Route = createFileRoute("/_app/entities/$entity/$id")({ validateSearch: z.object({ step: z.string().optional().catch(undefined) }), staticData: { tools: ["live"] }, component: EntityRoute });

function EntityRoute() {
  const { entity, id } = Route.useParams();
  const { at, step } = useAddress(Route);
  const { layouts } = useLayouts();
  const up = { label: layouts.entities[entity]?.title ?? spoken(entity), to: `/entities/${encodeURIComponent(entity)}` };
  const page = (file?: File) => <ThingFile key={`${entity}/${id}`} file={file} of={entity} id={id} up={up} picked={at.step} onPick={(kind) => step({ step: kind })} />;
  return <Answer of={useScoped(thingFileFn, { of: { entity, id } })} waiting={page()}>{page}</Answer>;
}
