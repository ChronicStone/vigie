import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createLinearIssue, muteLike, unmute, createAlert, deleteAlert, pauseAlert, testAlert, updateIssue } from "@server/api/reliability.ts";
import { checkAddressLive, mayUsePrivateAddress } from "@server/lib/checked-url.ts";
import { getRequest } from "@tanstack/react-start/server";
import { actorOf } from "@server/auth.ts";
import { declareIncident, postStatusUpdate, saveStatusConfig, setStatusPage, statusDesk, statusPage } from "@server/api/status.ts";
import type { AlertRule } from "@sdk";
import { may } from "./auth.ts";

const ruleIn = z.custom<AlertRule>((value) => typeof value === "object" && value !== null && "when" in value && "window" in value, "An alert needs a condition and a window.");

export const updateIssueFn = createServerFn({ method: "POST" }).middleware([may("issues:write")]).validator(z.object({ fps: z.array(z.string()).min(1).max(500), status: z.enum(["open", "resolved", "archived"]).optional(), days: z.number().optional(), priority: z.enum(["high", "medium", "low"]).nullable().optional(), assignee: z.string().nullable().optional(), comment: z.string().optional() })).handler(({ data: { fps, ...data }, context }) => { for (const fp of fps) updateIssue({ ...data, fp }, context.actor); });
export const muteIssuesFn = createServerFn({ method: "POST" }).middleware([may("issues:write")]).validator(z.object({ fp: z.string(), reason: z.string(), everywhere: z.boolean().optional() })).handler(({ data, context }) => muteLike(data, context.actor));
export const unmuteFn = createServerFn({ method: "POST" }).middleware([may("issues:write")]).validator(z.object({ id: z.string() })).handler(({ data, context }) => unmute(data, context.actor));
export const linearIssueFn = createServerFn({ method: "POST" }).middleware([may("issues:write")]).validator(z.object({ fp: z.string() })).handler(({ data, context }) => createLinearIssue(data, context.actor));
export const createAlertFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(z.object({ name: z.string(), family: z.string(), rule: ruleIn })).handler(async ({ data, context }) => {
  if (data.rule.when.source === "address") await checkAddressLive(data.rule.when.url, { allowPrivate: mayUsePrivateAddress(context.actor) });
  return createAlert(data, context.actor);
});
export const pauseAlertFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(z.object({ id: z.string(), paused: z.boolean() })).handler(({ data, context }) => pauseAlert(data, context.actor));
export const testAlertFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(z.object({ id: z.string() })).handler(({ data, context }) => testAlert(data.id, context.actor));
export const deleteAlertFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(z.object({ id: z.string() })).handler(({ data, context }) => deleteAlert(data.id, context.actor));

/** The one function open to everybody: statusPage answers visitors only when the page was made public. */
export const statusPageFn = createServerFn().validator(z.object({ project: z.string().optional() }).optional()).handler(async ({ data }) => statusPage(await actorOf(getRequest()), data?.project));
export const setStatusPageFn = createServerFn({ method: "POST" }).middleware([may("status-page:manage")]).validator(z.object({ public: z.boolean() })).handler(({ data, context }) => setStatusPage(data, context.actor));

const impactIn = z.enum(["minor", "major", "critical", "maintenance"]);
const stateIn = z.enum(["investigating", "identified", "monitoring", "resolved", "scheduled"]);
export const declareIncidentFn = createServerFn({ method: "POST" }).middleware([may("incidents:write")]).validator(z.object({ title: z.string(), impact: impactIn, monitors: z.array(z.string()), state: stateIn, message: z.string(), outageId: z.number().optional(), firedId: z.number().optional() })).handler(({ data, context }) => declareIncident(data, context.actor));
export const postStatusUpdateFn = createServerFn({ method: "POST" }).middleware([may("incidents:write")]).validator(z.object({ incidentId: z.number(), state: stateIn, message: z.string() })).handler(({ data, context }) => postStatusUpdate(data, context.actor));
const configIn = z.object({
  title: z.string(),
  description: z.string(),
  components: z.array(z.object({ key: z.string(), name: z.string(), group: z.string().optional() })).nullable(),
  show: z.object({ active: z.boolean(), history: z.boolean(), uptime: z.boolean(), past: z.boolean() }),
  days: z.union([z.literal(30), z.literal(60), z.literal(90)]),
});
export const statusDeskFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => statusDesk(context.actor));
export const saveStatusConfigFn = createServerFn({ method: "POST" }).middleware([may("status-page:manage")]).validator(configIn).handler(({ data, context }) => saveStatusConfig(data, context.actor));
