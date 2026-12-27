import { type ProjectPermission } from "./permissions.ts";

/** A tool written in definitions only says whether it changes something. V1 gave those that do to whoever may act on issues. */
export const permissionForCustom = (scope: "read" | "write"): ProjectPermission => (scope === "write" ? "issues:write" : "telemetry:read");
