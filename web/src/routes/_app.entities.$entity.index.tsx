import { createFileRoute } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { z } from "@web/lib/search.ts";
import { typed } from "@web/lib/words.ts";
import { ThingList } from "../definitions/things.tsx";

export const Route = createFileRoute("/_app/entities/$entity/")({ validateSearch: z.object({ q: typed, /** From 1, as people count them. */ page: z.number().int().min(2).optional().catch(undefined), only: z.literal("failed").optional().catch(undefined) }), staticData: { tools: ["period", "live"] }, component: EntitiesRoute });

function EntitiesRoute() {
  const { entity } = Route.useParams();
  const { at, step } = useAddress(Route);
  return <ThingList key={entity} entity={entity} q={at.q} page={at.page} failed={at.only === "failed"} onPage={(page) => step({ page: page > 1 ? page : undefined })} onClear={(what) => step({ [what]: undefined, page: undefined })} />;
}
