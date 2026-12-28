import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { assignees, issueList, issueOccurrence, issuePage, judgeIssue } from "@server/api/issues.ts";
import { issueMakeup, mergeIssues, splitIssue } from "@server/api/grouping.ts";
import { may, scoped } from "./auth.ts";

const fps = z.array(z.string()).min(1).max(500);
export const issueListFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ view: z.enum(["open", "mine", "expected", "fixed"]).optional(), q: z.string().optional() })).handler(({ data, context }) => issueList(data, context.actor));
export const issuePageFn = createServerFn().middleware([may("telemetry:read")]).validator(scoped({ fp: z.string() })).handler(({ data, context }) => issuePage(data, context.actor));
export const issueOccurrenceFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), fp: z.string(), trace: z.string(), event: z.string() })).handler(({ data }) => issueOccurrence(data));
/** Each of them, one after the other. */
export const judgeIssueFn = createServerFn({ method: "POST" }).middleware([may("issues:write")]).validator(z.object({ fps, verdict: z.enum(["expected", "watch", "fixed", "undo"]), note: z.string().max(500).optional() })).handler(async ({ data: { fps, ...data }, context }) => { for (const fp of fps) await judgeIssue({ ...data, fp }, context.actor); });
export const assigneesFn = createServerFn().middleware([may("issues:write")]).handler(({ context }) => assignees(context.actor));
/** What one issue is made of: each thing it says, and what was merged into it or split from it. */
export const issueMakeupFn = createServerFn().middleware([may("telemetry:read")]).validator(z.object({ env: z.string(), fp: z.string(), from: z.number(), to: z.number() })).handler(({ data }) => issueMakeup(data));
export const mergeIssuesFn = createServerFn({ method: "POST" }).middleware([may("issues:write")]).validator(z.object({ into: z.string(), fps: z.array(z.string()).min(1).max(100), why: z.string().max(500).optional() })).handler(({ data, context }) => mergeIssues(data, context.actor));
/** `part` alone takes out what was merged. `message` gives the errors that say this an issue of their own from now on. */
export const splitIssueFn = createServerFn({ method: "POST" }).middleware([may("issues:write")]).validator(z.object({ fp: z.string(), part: z.string().optional(), message: z.string().max(1000).optional() })).handler(({ data, context }) => splitIssue(data, context.actor));
