import type { ManifestJson } from "../../sdk/json/index.ts";
import { flowsIn } from "./flows.ts";
import { followed } from "./followed.ts";
import { placesOf } from "./one.ts";

/** Every flow such a thing goes through, and its key there. */
export function waysOf(manifest: Pick<ManifestJson, "entities"> & Parameters<typeof flowsIn>[0], entity: string, id: string) {
  const places = placesOf(manifest.entities[entity]!);
  const keys = places.flatMap(({ attribute, before, after, when }) => (attribute === "task.key" && !when.length ? [before + id + after] : []));
  return [
    ...followed().flatMap(({ id: process, keyPrefix }) => keys.filter((key) => keyPrefix && key.startsWith(keyPrefix)).map((key) => ({ process, key }))),
    ...Object.entries(flowsIn(manifest)).flatMap(([process, flow]) => { const place = flow.jobs ? undefined : places.find(({ attribute }) => attribute === flow.field); return place ? [{ process, key: place.before + id + place.after }] : []; }),
  ];
}
