import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { addAgent, agentPage, askAgent, changeAgent, connectTexts, removeAgent, removeTrigger, renewAgent, saveTrigger, sessionsOf, startedAgents, stopSession, testAgent, triggerChoices, triggerPast, triggersPage, turnTrigger } from "@server/api/triggers.ts";
import { config } from "@server/config.ts";
import { checkAddressLive, mayUsePrivateAddress } from "@server/lib/checked-url.ts";
import { may } from "./auth.ts";

const idIn = z.object({ id: z.string().max(200) });
const when = z.enum(["issue.new", "issue.came_back", "alert.fired", "alert.worse"]);
const only = z.strictObject({ service: z.string().max(200).optional(), error: z.string().max(300).optional(), alert: z.string().max(200).optional(), over: z.number().int().min(0).max(1_000_000).optional() });
const limits = z.strictObject({ aDay: z.number().int().min(1).max(10) }).nullable();
const rights = z.strictObject({ names: z.boolean(), requeue: z.boolean(), edit: z.boolean() });
const triggerIn = z.object({ id: z.string().max(200).optional(), name: z.string().trim().min(1).max(60), when, only, tells: z.array(z.string().max(120)).min(1).max(50).nullable(), limits, rights: rights.nullable() });

export const triggersFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => triggersPage(context.actor));
export const triggerChoicesFn = createServerFn().middleware([may("telemetry:read")]).handler(() => triggerChoices());
export const triggerPastFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ when, only })).handler(({ data }) => triggerPast(data));
/** One that starts an agent takes more than this right: `saveTrigger` checks it. */
export const saveTriggerFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(triggerIn).handler(({ data, context }) => saveTrigger(data, context.actor));
export const turnTriggerFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(idIn.extend({ on: z.boolean() })).handler(({ data, context }) => turnTrigger(data, context.actor));
export const removeTriggerFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(idIn).handler(({ data, context }) => removeTrigger(data.id, context.actor));

export const startedAgentsFn = createServerFn().middleware([may("project:manage")]).handler(({ context }) => startedAgents(context.actor));
export const agentPageFn = createServerFn().middleware([may("project:manage")]).validator(idIn).handler(({ data, context }) => agentPage(data.id, context.actor));
export const connectTextsFn = createServerFn().middleware([may("project:manage")]).handler(() => connectTexts());
export const addAgentFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(z.object({ kind: z.enum(["t3", "claude", "agent"]) })).handler(({ data, context }) => addAgent(data, context.actor));
export const changeAgentFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(idIn.extend({ address: z.string().trim().max(2000).optional(), token: z.string().trim().min(1).max(500).optional(), prompt: z.string().max(8000).optional() })).handler(async ({ data, context }) => {
  if (data.address !== undefined) await checkAddressLive(data.address, { allowPrivate: mayUsePrivateAddress(context.actor), requireHttps: config.mode === "server" });
  return changeAgent(data, context.actor);
});
export const renewAgentFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(idIn.extend({ which: z.enum(["secret", "key"]) })).handler(({ data, context }) => renewAgent(data, context.actor));
export const removeAgentFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(idIn).handler(({ data, context }) => removeAgent(data.id, context.actor));
export const testAgentFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(idIn).handler(({ data, context }) => testAgent(data.id, context.actor));
export const askAgentFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(z.object({ issue: z.string().max(200), agent: z.string().max(200), note: z.string().max(2000).optional(), trigger: z.object({ rights }).optional() })).handler(({ data, context }) => askAgent(data, context.actor));

export const sessionsFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ issue: z.string().max(200) })).handler(({ data, context }) => sessionsOf(data.issue, context.actor));
export const stopSessionFn = createServerFn({ method: "POST" }).middleware([may("issues:write")]).validator(idIn).handler(({ data, context }) => stopSession(data.id, context.actor));
