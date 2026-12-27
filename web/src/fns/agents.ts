import { createServerFn } from "@tanstack/react-start";
import { getRequestHeaders } from "@tanstack/react-start/server";
import { z } from "zod";
import { COMMAND_LINE_RIGHTS } from "@server/access/agents.ts";
import { connectAgent, connectionRequest, disconnectAgent, refuseAgent } from "@server/api/agents.ts";
import { may } from "./auth.ts";

/** `query` is the page's own address after the `?`. */
const asked = z.object({ query: z.string() });
const chosen = asked.extend({ projects: z.array(z.string()), environments: z.array(z.string()).nullable(), rights: z.array(z.enum(COMMAND_LINE_RIGHTS)), days: z.number() });

export const connectionRequestFn = createServerFn().middleware([may("telemetry:read")]).validator(asked).handler(({ data, context }) => connectionRequest({ query: data.query, headers: getRequestHeaders() }, context.actor));
export const connectAgentFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(chosen).handler(({ data: { query, ...choice }, context }) => connectAgent({ query, headers: getRequestHeaders() }, choice, context.actor));
export const refuseAgentFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(asked).handler(({ data, context }) => refuseAgent({ query: data.query, headers: getRequestHeaders() }, context.actor));
export const disconnectAgentFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ id: z.string() })).handler(({ data, context }) => disconnectAgent(data.id, context.actor));
