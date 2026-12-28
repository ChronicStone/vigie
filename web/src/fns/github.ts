import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { changeGithub, chooseRepository, disconnectGithub, githubHere, githubRepositories, readyToSay } from "@server/api/github.ts";
import { may } from "./auth.ts";

/** Whether GitHub is connected, what Vigie says there, and the last thing it said. To connect, open `/api/github/new?project=…&organisation=…`. */
export const githubFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => githubHere(context.actor));
/** What the last releases would have said there. */
export const readyToSayFn = createServerFn().middleware([may("telemetry:read")]).handler(({ context }) => readyToSay(context.actor));
export const githubRepositoriesFn = createServerFn().middleware([may("project:manage")]).handler(({ context }) => githubRepositories(context.actor));
export const chooseRepositoryFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(z.object({ id: z.number().int() })).handler(({ data, context }) => chooseRepository(data, context.actor));
export const changeGithubFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).validator(z.object({ verdict: z.boolean().optional(), proof: z.boolean().optional(), block: z.boolean().optional() })).handler(({ data, context }) => changeGithub(data, context.actor));
export const disconnectGithubFn = createServerFn({ method: "POST" }).middleware([may("project:manage")]).handler(({ context }) => disconnectGithub(context.actor));
