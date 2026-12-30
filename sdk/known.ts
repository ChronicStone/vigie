/** What the definitions of this app ask for of its jobs, its requests and its errors. Until they are read, nothing more than usual is sent. */
import { NOTHING, type Wanted } from "./send.ts";

type Names = readonly (string | undefined)[];
/** One for all the copies of the SDK in this process. */
const KEPT = Symbol.for("vigie@1.wanted");
const held = globalThis as { [KEPT]?: Wanted };
const wanted = () => held[KEPT] ?? NOTHING;
export const want = (next: Wanted) => void (held[KEPT] = next);

export const payloadOf = (job: string, payload: unknown) => wanted().payload(job, payload);
/** Which order, which customer: what this run is about, when the definitions say how to know. */
export const keyOf = (job: string, payload: unknown) => wanted().key(job, payload);
export const paramsOf = (names: Names, params: unknown) => wanted().params(names, params);
/** Of what was sent to a route, the fields that the definitions name, and nothing else. */
export const bodyOf = (names: Names, body: unknown) => wanted().body(names, body);

const namesOf = (error: Error) => [error.name === "Error" ? error.constructor.name : error.name, "code" in error && typeof error.code === "string" ? error.code : undefined] as const;
/** An error as definitions know it: by its class, with the fields they speak of. */
export function knownOf(error: unknown): { [field: string]: unknown; name: string } | undefined {
  if (!(error instanceof Error)) return undefined;
  const [name] = namesOf(error);
  const fields = wanted().error(namesOf(error), error);
  return fields || name !== error.name ? { ...fields, name } : undefined;
}
/** Whether the definitions speak of this error. */
export const isKnown = (error: unknown) => error instanceof Error && wanted().knows(namesOf(error));
