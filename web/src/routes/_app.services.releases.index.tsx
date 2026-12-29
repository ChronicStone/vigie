import { createFileRoute, redirect } from "@tanstack/react-router";
import { z } from "@web/lib/search.ts";
import { useAddress } from "@web/lib/address.ts";
import { ReleasesConsole } from "../services/releases.tsx";
import { releaseIn } from "../services/search.ts";

/** `at`: the marker that is read. */
const search = z.object({ q: z.string().optional().catch(undefined), at: z.string().optional().catch(undefined) });
export const Route = createFileRoute("/_app/services/releases/")({
  validateSearch: search,
  beforeLoad: ({ search: { at, ...search } }) => { const version = releaseIn(at); if (version) throw redirect({ to: "/services/releases/$version", params: { version }, search, replace: true }); },
  staticData: { tools: ["services"] },
  component: ReleasesPage,
});

function ReleasesPage() {
  const { at, set } = useAddress(Route);
  return <ReleasesConsole at={at} set={set} />;
}
