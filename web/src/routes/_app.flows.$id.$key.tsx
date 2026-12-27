import { createFileRoute } from "@tanstack/react-router";
import { thingFileFn } from "@web/fns/processes.ts";
import { useAddress } from "@web/lib/address.ts";
import { useScoped } from "@web/lib/api.ts";
import { z } from "@web/lib/search.ts";
import { toOf } from "@web/lib/subject.ts";
import { ThingFile, type File } from "../definitions/thing.tsx";
import { Answer } from "../kit/index.ts";

export const Route = createFileRoute("/_app/flows/$id/$key")({ validateSearch: z.object({ step: z.string().optional().catch(undefined) }), staticData: { tools: ["live"] }, component: OneRoute });

/** One order, one invoice: the same page as that of an entity of the project, reached through the flow. */
function OneRoute() {
  const { id, key } = Route.useParams();
  const { at, step } = useAddress(Route);
  const page = (file?: File) => <ThingFile key={key} file={file} of={id} id={key} up={{ label: file?.road?.process.title ?? "Flows", ...toOf({ is: "flow", id }) }} picked={at.step} onPick={(kind) => step({ step: kind })} />;
  return <Answer of={useScoped(thingFileFn, { of: { process: id, key } })} waiting={page()}>{page}</Answer>;
}
