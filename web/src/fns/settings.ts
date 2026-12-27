import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { changeReach, invitePerson, mySelf, onePerson, peoplePage, rolesPage } from "@server/api/people-page.ts";
import { dataPage } from "@server/api/data-page.ts";
import { auditEntry, auditList } from "@server/api/audit-page.ts";
import { agentCalls, agentsPage, approvalPage } from "@server/api/agents-page.ts";
import { changeChannel, channelsPage, tellWith, testChannel } from "@server/api/channels-page.ts";
import { changeSignInRules } from "@server/api/company.ts";
import { keyCalls } from "@server/api/keys.ts";
import { addLeaveOut, leaveOutPreview, removeLeaveOut } from "@server/api/left-out.ts";
import { keysPage } from "@server/api/keys-page.ts";
import { redactionPreview, saveRedaction } from "@server/api/redaction.ts";
import { readDefinitionsAgain } from "@server/api/settings.ts";
import { projectsPage } from "@server/api/projects-page.ts";
import { changeMyName, youPage } from "@server/api/you-page.ts";
import { serverPage } from "@server/api/server-page.ts";
import { securityPage } from "@server/api/security-page.ts";
import { settingsMenu } from "@server/api/settings-menu.ts";
import { LEAVABLE } from "@server/lib/left-out.ts";
import { config } from "@server/config.ts";
import { checkAddressLive, mayUsePrivateAddress } from "@server/lib/checked-url.ts";
import { readable } from "@server/state/readable.ts";
import { may } from "./auth.ts";

const idIn = z.object({ id: z.string() });
const reach = z.object({ role: z.string(), project: z.string().nullable(), environments: z.array(z.string()).min(1).nullable() });

export const peoplePageFn = createServerFn().middleware([may("people:manage")]).handler(({ context }) => peoplePage(context.actor));
export const onePersonFn = createServerFn().middleware([may("people:manage")]).validator(idIn).handler(({ data, context }) => onePerson(data.id, context.actor));
export const invitePersonFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(z.object({ email: z.string().trim().email(), reach })).handler(({ data, context }) => invitePerson(data, context.actor));
export const changeReachFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(z.object({ to: z.union([z.object({ person: z.string() }), z.object({ team: z.string() })]), reaches: z.array(reach).max(200) })).handler(({ data, context }) => changeReach(data, context.actor));
/** Whoever gives access needs to know what each role allows. */
export const rolesPageFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => rolesPage(context.actor));
export const mySelfFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => mySelf(context.actor));
export const securityPageFn = createServerFn().middleware([may("sign-in:manage")]).handler(({ context }) => securityPage(context.actor));
export const settingsMenuFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => settingsMenu(context.actor));
export const keysPageFn = createServerFn().middleware([may("keys:manage")]).handler(({ context }) => keysPage(context.actor));
export const keyCallsFn = createServerFn().middleware([may("keys:manage")]).validator(idIn).handler(({ data, context }) => keyCalls(data.id, context.actor));
/** Their own agents, or everyone's for whoever manages them: `agents.ts` checks it. */
export const agentsPageFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => agentsPage(context.actor));
export const agentCallsFn = createServerFn().middleware([may("telemetry:read")]).validator(idIn).handler(({ data, context }) => agentCalls(data.id, context.actor));
export const changeAgentRulesFn = createServerFn({ method: "POST" }).middleware([may("agents:manage")]).validator(z.object({ agents: z.enum(["off", "read", "write"]), agentMaxDays: z.number() }).partial()).handler(({ data, context }) => changeSignInRules(data, context.actor));
/** Only for the person whose agent asked: `approvals.ts` checks it. */
export const approvalPageFn = createServerFn().middleware([may("telemetry:read")]).validator(idIn).handler(({ data, context }) => approvalPage(data.id, context.actor));
export const channelsPageFn = createServerFn().middleware([may("channels:manage")]).handler(() => channelsPage());
export const changeChannelFn = createServerFn({ method: "POST" }).middleware([may("channels:manage")]).validator(idIn.extend({ target: z.string().trim().min(1).max(2000) })).handler(async ({ data, context }) => {
  const row = readable().query<{ kind: string }, [string]>("SELECT kind FROM channels WHERE id = ?").get(data.id);
  if (row && row.kind !== "email") await checkAddressLive(data.target, { allowPrivate: mayUsePrivateAddress(context.actor), requireHttps: config.mode === "server" });
  return changeChannel(data, context.actor);
});
export const testChannelFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(z.object({ name: z.string() })).handler(({ data, context }) => testChannel(data.name, context.actor));
export const tellWithFn = createServerFn({ method: "POST" }).middleware([may("alerts:write")]).validator(z.object({ alert: z.string(), channels: z.array(z.string()) })).handler(({ data, context }) => tellWith(data, context.actor));
export const projectsPageFn = createServerFn().middleware([may("project:manage")]).handler(({ context }) => projectsPage(context.actor));
export const dataPageFn = createServerFn().middleware([may("project:manage")]).handler(({ context }) => dataPage(context.actor));
export const serverPageFn = createServerFn().middleware([may("system:read")]).handler(({ context }) => serverPage(context.actor));
const maskRules = z.object({ attributes: z.array(z.string().max(500)).max(200).readonly(), paths: z.array(z.string().max(500)).max(200).readonly(), patterns: z.array(z.object({ source: z.string().max(500), flags: z.string().max(8) })).max(200).readonly() }).partial();
/** It shows values as they are stored, which only those who decide what is hidden need. */
export const tryRulesFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(z.object({ env: z.string(), rules: maskRules })).handler(({ data }) => redactionPreview(data));
export const saveRulesFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(maskRules).handler(({ data, context }) => saveRedaction(data, context.actor));
const leaveOut = z.object({ kind: z.enum(LEAVABLE), name: z.string().trim().max(500), keep: z.number().int().min(0).max(99) });
export const tryLeaveOutFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(z.object({ env: z.string(), rule: leaveOut })).handler(({ data }) => leaveOutPreview(data));
export const addLeaveOutFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(leaveOut).handler(({ data, context }) => addLeaveOut(data, context.actor));
export const removeLeaveOutFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(idIn).handler(({ data, context }) => removeLeaveOut(data, context.actor));

const auditAsked = z.object({ kind: z.enum(["access", "changes", "refused"]).optional(), actor: z.string().max(200).optional(), from: z.number().optional(), to: z.number().optional(), text: z.string().max(200).optional() });
export const auditListFn = createServerFn().middleware([may("audit:read")]).validator(auditAsked.extend({ before: z.number().int().optional(), limit: z.number().int().min(1).max(100).optional() })).handler(({ data }) => auditList(data));
export const auditEntryFn = createServerFn().middleware([may("audit:read")]).validator(z.object({ id: z.number().int() })).handler(({ data }) => auditEntry(data.id));

export const youPageFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => youPage(context.actor));
export const changeMyNameFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(z.object({ name: z.string().trim().min(1).max(80) })).handler(({ data, context }) => changeMyName(data.name, context.actor));
export const readDefinitionsAgainFn = createServerFn({ method: "POST" }).middleware([may("definitions:manage")]).handler(({ context }) => readDefinitionsAgain(context.actor));
