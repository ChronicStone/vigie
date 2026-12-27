import { createServerFn } from "@tanstack/react-start";
import { commandRuns } from "@server/api/commands.ts";
import { may, scopeIn } from "./auth.ts";

export const commandRunsFn = createServerFn().middleware([may("telemetry:read")]).validator(scopeIn).handler(({ data }) => commandRuns(data));
