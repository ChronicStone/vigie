import { DEFAULT_PROJECT } from "../access/store.ts";
import { type OfProject } from "../access/types.ts";

/** Where telemetry comes from, as its key says. Without an environment, the telemetry names its own. */
export type Origin = { project: OfProject; environment?: string; /** A page sent it, so anyone could have. */ page?: true };

/** The field that says so on an event. Whatever the event says of it is replaced. */
export const SENT_BY = "vigie.sentBy";

/** What needs no key, such as a Vigie running on someone's own machine. */
export const HERE: Origin = { project: { id: DEFAULT_PROJECT, dataKey: "" } };
