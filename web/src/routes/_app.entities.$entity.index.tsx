import { createFileRoute } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { z } from "@web/lib/search.ts";
import { typed } from "@web/lib/words.ts";
import { ThingList } from "../definitions/things.tsx";

export const Route = createFileRoute("/_app/entities/$entity/")({ validateSearch: z.object({ q: typed }), staticData: { tools: ["period", "live"] }, component: EntitiesRoute });

function EntitiesRoute() {
  const { entity } = Route.useParams();
  const { at, set } = useAddress(Route);
  return <ThingList key={entity} entity={entity} q={at.q} onClear={() => set({ q: undefined })} />;
}
