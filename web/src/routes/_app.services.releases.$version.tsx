import { createFileRoute } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import { useAddress } from "@web/lib/address.ts";
import { ReleasesConsole } from "../services/releases.tsx";

const search = z.object({ q: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/_app/services/releases/$version")({ validateSearch: search, staticData: { tools: ["services"] }, component: OneRelease });

function OneRelease() {
  const { version } = Route.useParams();
  const { at, set } = useAddress(Route);
  return <ReleasesConsole version={version} at={at} set={set} />;
}
