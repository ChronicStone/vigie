import { APPLIES } from "../access/roles.ts";

/** Read by the server and by `vigie login`, which must not load the server. */
export const COMMAND_LINE = "vigie-command-line";
/** What its commands do: read, declare releases and markers, and apply definitions. The person can give less, or more. */
export const COMMAND_LINE_ASKS: readonly string[] = ["telemetry:read", ...APPLIES, "offline_access"];
