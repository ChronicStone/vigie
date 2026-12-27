import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { dashboards, deleteDashboard } from "@server/api/dashboards.ts";
import { addToken, decideLink, dropToken, pendingLink, renewToken } from "@server/api/keys.ts";
import { cancelInvite, dropMember, addChannel, removeChannel, resetPassword, dropTwoFactor, endSessionOf, signOutEverywhere, turnOff } from "@server/api/settings.ts";
import { config } from "@server/config.ts";
import { checkAddressLive, mayUsePrivateAddress } from "@server/lib/checked-url.ts";
import { may } from "./auth.ts";

const idIn = z.object({ id: z.string() });

export const dashboardsFn = createServerFn().middleware([may("telemetry:read")]).handler(() => dashboards());
export const deleteDashboardFn = createServerFn({ method: "POST" }).middleware([may("dashboards:write")]).validator(idIn).handler(({ data, context }) => deleteDashboard(data.id, context.actor));

export const addChannelFn = createServerFn({ method: "POST" }).middleware([may("channels:manage")]).validator(z.object({ kind: z.enum(["slack", "discord", "webhook", "email"]), name: z.string(), target: z.string().url() })).handler(async ({ data, context }) => {
  if (data.kind !== "email") await checkAddressLive(data.target, { allowPrivate: mayUsePrivateAddress(context.actor), requireHttps: config.mode === "server" });
  return addChannel(data, context.actor);
});
export const removeChannelFn = createServerFn({ method: "POST" }).middleware([may("channels:manage")]).validator(idIn).handler(({ data, context }) => removeChannel(data.id, context.actor));
export const cancelInviteFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(idIn).handler(({ data, context }) => cancelInvite(data.id, context.actor));
export const dropMemberFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(idIn).handler(({ data, context }) => dropMember(data.id, context.actor));
export const resetPasswordFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(idIn).handler(({ data, context }) => resetPassword(data.id, context.actor));
export const dropTwoFactorFn = createServerFn({ method: "POST" }).middleware([may("owners:manage")]).validator(idIn).handler(({ data, context }) => dropTwoFactor(data.id, context.actor));
export const turnOffFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(z.object({ id: z.string(), off: z.boolean() })).handler(({ data, context }) => turnOff(data, context.actor));
export const endSessionOfFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(idIn.extend({ session: z.string() })).handler(({ data, context }) => endSessionOf(data, context.actor));
export const signOutEverywhereFn = createServerFn({ method: "POST" }).middleware([may("people:manage")]).validator(idIn).handler(({ data, context }) => signOutEverywhere(data.id, context.actor));
export const addTokenFn = createServerFn({ method: "POST" }).middleware([may("keys:manage")]).validator(z.object({ kind: z.enum(["ingest", "browser", "api", "mcp", "deploy"]), name: z.string(), scope: z.enum(["read", "write", "apply"]), project: z.string().optional(), environment: z.string().optional(), days: z.number().int().positive().nullable().optional(), sites: z.array(z.string().max(300)).max(100).optional(), perMinute: z.number().int().min(1).max(100_000).optional() })).handler(({ data, context }) => addToken(data, context.actor));
export const renewTokenFn = createServerFn({ method: "POST" }).middleware([may("keys:manage")]).validator(z.object({ id: z.string(), days: z.number().int().positive().nullable().optional(), keepHours: z.number().optional() })).handler(({ data, context }) => renewToken(data, context.actor));
export const dropTokenFn = createServerFn({ method: "POST" }).middleware([may("keys:manage")]).validator(idIn).handler(({ data, context }) => dropToken(data.id, context.actor));
export const pendingLinkFn = createServerFn().middleware([may("keys:manage")]).validator(z.object({ code: z.string() })).handler(({ data, context }) => pendingLink(data.code, context.actor));
export const decideLinkFn = createServerFn({ method: "POST" }).middleware([may("keys:manage")]).validator(z.object({ code: z.string(), allow: z.boolean(), environment: z.string().optional() })).handler(({ data, context }) => decideLink(data, context.actor));
