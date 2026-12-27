import { createFileRoute } from "@tanstack/react-router";
import { useAddress } from "@web/lib/address.ts";
import { z } from "@web/lib/search.ts";
import { CompareEvents } from "../events/compare.tsx";

const search = z.object({
  kind: z.string().optional().catch(undefined),
  /** Which of them: `firstByte>300`. */
  q: z.coerce.string().optional().catch(undefined),
  /** What they are compared with, when it is not the rest of their kind. */
  vs: z.coerce.string().optional().catch(undefined),
  /** The line of the table that is drawn. */
  on: z.string().optional().catch(undefined),
});
export const Route = createFileRoute("/_app/logs/compare")({ validateSearch: search, staticData: { tools: ["period"] }, component: Page });
function Page() {
  const { at: { kind = "request", q, vs, on }, step, set } = useAddress(Route);
  return <CompareEvents {...{ kind, q, vs, on, step, set }} />;
}
