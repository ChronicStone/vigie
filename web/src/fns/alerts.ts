import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import type { AlertRule } from "@sdk";
import { alertList, alertPage, alertTargets, alertTrial, judgeAlert, quietAlert, workIncident } from "@server/api/alerts.ts";
import { alertTimes } from "@server/api/alert-times.ts";
import { incidentList, incidentPage } from "@server/api/incidents.ts";
import { objectivePage } from "@server/api/objectives.ts";
import { deleteProductionRule, updateAlert } from "@server/api/reliability.ts";
import { tryAddress } from "@server/api/uptime.ts";
import { worthWatching } from "@server/api/worth-watching.ts";
import { checkAddressLive, mayUsePrivateAddress } from "@server/lib/checked-url.ts";
import { readable } from "@server/state/readable.ts";
import { may } from "./auth.ts";

const ruleIn = z.custom<AlertRule>((value) => typeof value === "object" && value !== null && "when" in value && "window" in value, "An alert needs a condition and a window.");
const alertIn = z.object({ id: z.string() });

export const incidentListFn = createServerFn().middleware([may("telemetry:read")]).handler(() => incidentList());
export const incidentPageFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ id: z.number().int() })).handler(({ data }) => incidentPage(data));
/** An objective or a rule of the code that no alert watches. */
export const objectivePageFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), id: z.string() })).handler(({ data }) => objectivePage(data));
export const deleteRuleFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(alertIn).handler(({ data, context }) => deleteProductionRule(data.id, context.actor));
export const alertListFn = createServerFn().middleware([may("telemetry:read")]).handler(() => alertList());
/** While nothing is watched: what could be, and how it stands now. */
export const worthWatchingFn = createServerFn().middleware([may("telemetry:read")]).handler(() => worthWatching());
export const alertPageFn = createServerFn().middleware([may("telemetry:read")]).validator(alertIn).handler(({ data }) => alertPage(data));
export const alertTargetsFn = createServerFn().middleware([may("telemetry:read")]).handler(() => alertTargets());
export const alertTrialFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ rule: ruleIn })).handler(({ data, context }) => alertTrial(data, context.actor));
/** What stood around the times it fires. */
export const alertTimesFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ rule: ruleIn, spans: z.array(z.object({ from: z.number(), to: z.number().nullable() })).max(500) })).handler(({ data, context }) => alertTimes(data, context.actor));
const goodIn = z.object({ status: z.number().int().min(100).max(599).optional(), within: z.number().int().min(1).max(10_000).optional(), contains: z.string().max(500).optional(), certificate: z.number().int().min(1).max(365).optional() });
/** Asks an address once, before it is watched. */
export const tryAddressFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(z.object({ url: z.string().max(2000), good: goodIn })).handler(({ data, context }) => tryAddress(data, context.actor));
export const updateAlertFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(alertIn.extend({ name: z.string().trim().min(1).max(120).optional(), rule: ruleIn.optional() })).handler(async ({ data, context }) => {
  if (data.rule?.when.source === "address") {
    const existing = readable().query<{ rule: string }, [string]>("SELECT rule FROM alerts WHERE id = ?").get(data.id);
    const oldWhen = existing ? (JSON.parse(existing.rule) as AlertRule).when : null;
    const unchanged = oldWhen?.source === "address" && oldWhen.url === data.rule.when.url;
    if (!unchanged) await checkAddressLive(data.rule.when.url, { allowPrivate: mayUsePrivateAddress(context.actor) });
  }
  return updateAlert(data, context.actor);
});
export const quietAlertFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(alertIn.extend({ minutes: z.number().int().min(0).max(10_080) })).handler(({ data, context }) => quietAlert(data, context.actor));
export const judgeAlertFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(alertIn.extend({ verdict: z.enum(["right", "expected", "undo"]), note: z.string().max(500).optional() })).handler(({ data, context }) => judgeAlert(data, context.actor));
export const workIncidentFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(z.object({ id: z.number().int(), owner: z.string().max(120).nullable().optional(), note: z.string().max(2000).optional() })).handler(({ data, context }) => workIncident(data, context.actor));
