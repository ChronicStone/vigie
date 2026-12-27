import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { addCompanySignIn, changeCompanySignIn, changeSignInRules, connectMyself, connectPerson, openCompanySignIn, peopleOfCompany, removeCompanySignIn, signInWithGoogle } from "@server/api/company.ts";
import { endMyOtherSessions, endMySession } from "@server/api/sessions.ts";
import { may } from "./auth.ts";

const idIn = z.object({ id: z.string() });
const field = z.string().trim().max(300).optional();
const settings = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("oidc"), issuer: z.string().url().max(500), clientId: z.string().trim().min(1).max(300), emailField: field }),
  z.object({ kind: z.literal("saml"), metadata: z.string().min(1).max(500_000), emailField: field, nameField: field }),
]);
const gift = z.object({ role: z.string(), project: z.string().nullable(), environments: z.array(z.string()).nullable() });
const newcomers = z.discriminatedUnion("let", [z.object({ let: z.literal("none") }), z.object({ let: z.literal("everyone"), gift: gift.optional() })]);
const domains = z.array(z.string().max(253)).max(50);
const rules = z
  .object({ twoFactor: z.enum(["optional", "admins", "everyone"]), twoFactorGraceDays: z.number(), signIn: z.enum(["any", "company-only"]), sessionDays: z.number(), tokenMaxDays: z.number().nullable(), agents: z.enum(["off", "read", "write"]), agentMaxDays: z.number(), auditDays: z.number(), sharing: z.enum(["off", "team", "anyone"]), shareMaxDays: z.number() })
  .partial();

export const addCompanySignInFn = createServerFn({ method: "POST" }).middleware([may("sign-in:manage")]).validator(z.object({ name: z.string().max(80), kind: z.enum(["oidc", "saml"]), domains })).handler(({ data, context }) => addCompanySignIn(data, context.actor));
export const changeCompanySignInFn = createServerFn({ method: "POST" }).middleware([may("sign-in:manage")]).validator(idIn.extend({ name: z.string().max(80).optional(), domains: domains.optional(), settings: settings.optional(), clientSecret: z.string().max(1000).optional(), newcomers: newcomers.optional(), secondFactor: z.boolean().optional() })).handler(({ data, context }) => changeCompanySignIn(data, context.actor));
export const signInWithGoogleFn = createServerFn({ method: "POST" }).middleware([may("sign-in:manage")]).validator(z.object({ domains, clientId: z.string().trim().max(300), clientSecret: z.string().trim().max(1000) })).handler(({ data, context }) => signInWithGoogle(data, context.actor));
export const openCompanySignInFn = createServerFn({ method: "POST" }).middleware([may("sign-in:manage")]).validator(idIn.extend({ open: z.boolean() })).handler(({ data, context }) => openCompanySignIn(data, context.actor));
export const removeCompanySignInFn = createServerFn({ method: "POST" }).middleware([may("sign-in:manage")]).validator(idIn).handler(({ data, context }) => removeCompanySignIn(data.id, context.actor));
export const peopleOfCompanyFn = createServerFn().middleware([may("sign-in:manage")]).validator(idIn).handler(({ data, context }) => peopleOfCompany(data.id, context.actor));
export const connectPersonFn = createServerFn({ method: "POST" }).middleware([may("sign-in:manage")]).validator(idIn.extend({ person: z.string(), email: z.string().email() })).handler(({ data, context }) => connectPerson(data, context.actor));
export const changeSignInRulesFn = createServerFn({ method: "POST" }).middleware([may("sign-in:manage")]).validator(rules).handler(({ data, context }) => changeSignInRules(data, context.actor));

/** Everyone's own account. */
export const connectMyselfFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(idIn).handler(({ data, context }) => connectMyself(data.id, context.actor));
export const endMySessionFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).validator(idIn).handler(({ data, context }) => endMySession(data.id, context.actor));
export const endMyOtherSessionsFn = createServerFn({ method: "POST" }).middleware([may("telemetry:read")]).handler(({ context }) => endMyOtherSessions(context.actor));
